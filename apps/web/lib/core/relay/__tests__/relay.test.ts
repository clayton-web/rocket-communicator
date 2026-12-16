import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  applyCallback,
  constantTimeEqual,
  newJob,
  parseCallback,
  sweepTimeouts,
} from '../callback';
import { submitRelayJob } from '../client';
import { buildCarriedContext, buildJobPayload } from '../context';

// All data here is synthetic.

describe('carried context', () => {
  it('keeps newest turns that fit, shown oldest first, and marks purged text', () => {
    const turns = [
      { requestId: 'r1', owner: 'first', rocket: 'a1' },
      { requestId: 'r2', owner: null, rocket: null },
      { requestId: 'r3', owner: 'third', rocket: 'a3' },
    ];
    const c = buildCarriedContext(turns);
    expect(c.included).toEqual(['r1', 'r3']);
    expect(c.context.indexOf('first')).toBeLessThan(c.context.indexOf('third'));
    const small = buildCarriedContext(turns, 40);
    expect(small.included).toEqual(['r3']);
    const purged = buildCarriedContext([{ requestId: 'p', owner: 'x', rocket: null }]);
    expect(purged.context).toContain('(no answer recorded)');
  });
  it('builds a payload with attempt-scoped correlation id and inputs by URL', () => {
    const { payload } = buildJobPayload({
      jobId: 'job_1',
      attempt: 2,
      task: 'synthetic task',
      turns: [],
      inputs: [
        {
          attachmentId: 'att1',
          mime: 'image/jpeg',
          bytes: 10,
          url: 'https://storage.example.invalid/s/att1',
        },
      ],
      callbackUrl: 'https://core.example.invalid/api/v1/core/relay-callback',
    });
    expect(payload.correlation_id).toBe('job_1.2');
    expect(payload.inputs[0]?.url).toMatch(/^https:/);
    expect(payload.limits.read_draft_only).toBe(true);
  });
});

describe('submit', () => {
  const { payload } = buildJobPayload({
    jobId: 'job_1',
    attempt: 1,
    task: 't',
    turns: [],
    callbackUrl: 'https://core.example.invalid/cb',
  });
  const ep = { webhookUrl: 'https://webhook.example.invalid/x', bearerKey: 'synthetic-key' };
  it('accepts 200 and reads runUuid; sends bearer header', async () => {
    let auth = '';
    const out = await submitRelayJob(ep, payload, async (_u, init) => {
      auth = init.headers.authorization ?? '';
      return { status: 200, body: '{"success":true,"runUuid":"abc"}' };
    });
    expect(out).toEqual({ kind: 'accepted', runUuid: 'abc' });
    expect(auth).toBe('Bearer synthetic-key');
  });
  it('reports rejection and unknown without retrying', async () => {
    let calls = 0;
    const rej = await submitRelayJob(ep, payload, async () => {
      calls += 1;
      return { status: 401, body: '' };
    });
    expect(rej).toEqual({ kind: 'rejected', status: 401 });
    const unk = await submitRelayJob(ep, payload, async () => {
      calls += 1;
      throw new Error('timeout');
    });
    expect(unk.kind).toBe('unknown');
    expect(calls).toBe(2);
  });
});

describe('callbacks', () => {
  const ev = (o: Record<string, unknown>) => {
    const p = parseCallback(JSON.stringify(o));
    if (!p.ok) throw new Error(p.reason);
    return p.event;
  };
  it('rejects malformed bodies', () => {
    expect(parseCallback('nope')).toEqual({ ok: false, reason: 'invalid_json' });
    expect(
      parseCallback(JSON.stringify({ correlation_id: 'bad', event: 'final', seq: 1 })),
    ).toEqual({ ok: false, reason: 'bad_correlation_id' });
    expect(
      parseCallback(JSON.stringify({ correlation_id: 'j.1', event: 'weird', seq: 1 })),
    ).toEqual({ ok: false, reason: 'bad_event' });
  });
  it('verifies artifact digest and size', () => {
    const bytes = Buffer.from('SYNTHETIC');
    const good = {
      name: 'a.txt',
      mime: 'text/plain',
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      content_base64: bytes.toString('base64'),
    };
    expect(
      parseCallback(
        JSON.stringify({
          correlation_id: 'j.1',
          event: 'final',
          seq: 2,
          result: { artifacts: [good] },
        }),
      ).ok,
    ).toBe(true);
    const bad = { ...good, sha256: 'f'.repeat(64) };
    expect(
      parseCallback(
        JSON.stringify({
          correlation_id: 'j.1',
          event: 'final',
          seq: 2,
          result: { artifacts: [bad] },
        }),
      ),
    ).toEqual({ ok: false, reason: 'artifact_digest_mismatch' });
  });
  it('runs started, progress, final; ignores duplicates; first terminal wins', () => {
    const job = newJob('j');
    job.state = 'submitted';
    expect(applyCallback(job, ev({ correlation_id: 'j.1', event: 'started', seq: 1 }), 1000)).toBe(
      'applied',
    );
    expect(
      applyCallback(
        job,
        ev({ correlation_id: 'j.1', event: 'progress', seq: 2, message: 'step 1' }),
        2000,
      ),
    ).toBe('applied');
    expect(job.progress).toBe('step 1');
    const fin = ev({
      correlation_id: 'j.1',
      event: 'final',
      seq: 3,
      result: {
        answer: 'Synthetic answer https://craigslist.org/x',
        limitations: ['synthetic limitation'],
      },
    });
    expect(applyCallback(job, fin, 3000)).toBe('applied');
    expect(job.state).toBe('completed');
    expect(job.answer).not.toContain('craigslist.org');
    expect(job.limitations.length).toBe(2);
    expect(applyCallback(job, fin, 3100)).toBe('duplicate');
    expect(applyCallback(job, ev({ correlation_id: 'j.1', event: 'error', seq: 4 }), 3200)).toBe(
      'ignored_terminal',
    );
    expect(job.state).toBe('completed');
  });
  it('rejects unknown jobs and stale attempts', () => {
    const job = newJob('j');
    job.attempt = 2;
    expect(
      applyCallback(undefined, ev({ correlation_id: 'j.2', event: 'started', seq: 1 }), 0),
    ).toBe('unknown_job');
    expect(applyCallback(job, ev({ correlation_id: 'other.2', event: 'started', seq: 1 }), 0)).toBe(
      'unknown_job',
    );
    expect(applyCallback(job, ev({ correlation_id: 'j.1', event: 'started', seq: 1 }), 0)).toBe(
      'wrong_attempt',
    );
  });
  it('maps approval_required, error and cancel', () => {
    const a = newJob('a');
    applyCallback(
      a,
      ev({
        correlation_id: 'a.1',
        event: 'approval_required',
        seq: 1,
        result: { draft: { text: 'synthetic draft' } },
      }),
      1,
    );
    expect(a.state).toBe('needs_owner');
    const e = newJob('e');
    applyCallback(e, ev({ correlation_id: 'e.1', event: 'error', seq: 1, message: 'boom' }), 1);
    expect(e.state).toBe('failed');
    const c = newJob('c');
    c.cancelRequested = true;
    applyCallback(
      c,
      ev({ correlation_id: 'c.1', event: 'final', seq: 1, result: { answer: 'late' } }),
      1,
    );
    expect(c.state).toBe('cancelled');
  });
  it('times out jobs that never start or stop reporting', () => {
    const j = newJob('j');
    j.state = 'submitted';
    j.submittedAtMs = 0;
    expect(sweepTimeouts(j, 179_000)).toBe(false);
    expect(sweepTimeouts(j, 181_000)).toBe(true);
    expect(j.state).toBe('timed_out');
    const r = newJob('r');
    r.state = 'running';
    r.lastEventAtMs = 0;
    expect(sweepTimeouts(r, 601_000)).toBe(true);
  });
  it('compares secrets in constant time', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });
});
