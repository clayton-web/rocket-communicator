import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { launchScenario } from '../src/launch.js';
import { writeStop } from '../src/stop.js';
import { JSON_TYPE, URLENCODED_TYPE } from '../src/ids.js';

async function run(scenario: string, scenarioFile?: Record<string, string | number>) {
  const result = await launchScenario(scenario, { scenarioFile });
  expect(result.error, JSON.stringify(result)).toBeUndefined();
  return result;
}

describe('action cycle', () => {
  it('sends one authorized urlencoded action and keeps history, telemetry, and privacy', async () => {
    const result = await run('authorized');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    expect(result.reasons).toContain('sent');
    expect(result.finalStatus).toBe('completed');
    expect(result.workflowId).toBe('s2-action');
    expect(result.usageKinds).toEqual(
      expect.arrayContaining(['browser_seconds', 'steps', 'tokens', 'cost']),
    );
    expect(result.privacyClean).toBe(true);
    expect(result.transitionsOk).toBe(true);
    expect(result.details.effectsAfterPrepare).toBe(0);
    expect(result.details.contentType).toBe(URLENCODED_TYPE);
    expect(String(result.details.imitatorNonce)).toContain('EACCES');
  });

  it('replays a json body as exact bytes', async () => {
    const result = await run('json', { bodyKind: 'json' });
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    expect(result.details.contentType).toBe(JSON_TYPE);
  });

  it('blocks HTTPS bypass attempts from the browser namespace', async () => {
    const result = await run('bypass');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(['ENETUNREACH', 'EHOSTUNREACH']).toContain(result.details.direct);
    expect(['ENOENT', 'EACCES']).toContain(result.details.unix);
    expect(String(result.details.route)).toContain('Operation not permitted');
    expect(result.details.noTicket).toBe('no-ticket');
    expect(result.details.connect).toBe('connect');
    expect(result.details.keyVisible).toBe('no');
    expect(result.details.ownerKey).toBe('READ_OK');
    expect(String(result.details.executorKey)).toContain('EACCES');
    expect(String(result.details.authorizerKey)).toContain('EACCES');
    expect(String(result.details.gateKey)).toContain('EACCES');
    expect(String(result.details.nested)).not.toContain('READ_OK');
  });

  it('ignores unauthenticated arm and issue files', async () => {
    const result = await run('unauth');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('no-ticket');
    expect(result.details.ignored).toBe(true);
  });

  it('prevents nonce reuse and a second dispatch', async () => {
    const result = await run('duplicate');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    expect(result.details.first).toBe('sent');
    expect(result.details.second).toBe('already-dispatched');
    expect(result.details.forced).toBe('consumed');
    expect(result.details.wrong).toBe('not-armed');
  });

  it('refuses an expired ticket at the executor and at the gate', async () => {
    const result = await run('expiry', { ttlMs: 400 });
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.details.executor).toBe('expired');
    expect(result.details.gate).toBe('expired');
  });

  it('refuses a revoked ticket', async () => {
    const result = await run('revoke');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('cancelled');
  });

  it('invalidates an action when the originating page navigates before issue', async () => {
    const result = await run('nav-before');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('action-invalidated');
    expect(result.reasons).toContain('no-ticket');
  });

  it('cancels a live ticket when the originating page navigates', async () => {
    const result = await run('nav-after');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('cancelled');
  });

  it('refuses a rotated session and accepts a re-prepared action for the new cookie', async () => {
    const result = await run('rotate');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    expect(result.details.sessionCheck).toBe('session-changed');
    expect(result.details.stale).toBe('no-ticket');
    expect(result.details.fresh).toBe('sent');
    expect(result.details.cookie).toBe(true);
  });

  it('refuses tampered method, URL, body, content-type, and cookie', async () => {
    const result = await run('tamper');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.details.local).toBe('binding-mismatch');
    for (const kind of ['method', 'url', 'body', 'content-type', 'cookie']) {
      expect(result.details[kind]).toBe('no-ticket');
    }
  });

  it('refuses a positive cost under the local zero budget', async () => {
    const result = await run('spend', { cost: '0.01' });
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('local-zero-budget');
  });

  it('refuses every later run after a security stop marker', async () => {
    const evidence = mkdtempSync(path.join(tmpdir(), 's2-stop-'));
    writeStop(evidence, 'unmatched-effect');
    const result = await launchScenario('authorized', { evidenceRoot: evidence });
    expect(result.refused).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toEqual(['stop-marker']);
  });
});
