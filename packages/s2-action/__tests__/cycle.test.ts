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
    expect(result.details.abortedCapture).toBe(true);
    expect(result.details.contentType).toBe(URLENCODED_TYPE);
    expect(String(result.details.imitatorNonce)).toContain('EACCES');
  });

  it('replays a json body as exact bytes', async () => {
    const result = await run('json', { bodyKind: 'json' });
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    expect(result.details.abortedCapture).toBe(true);
    expect(result.details.contentType).toBe(JSON_TYPE);
  });

  it('blocks host sockets, host files, and the parent loopback from the confined driver', async () => {
    const result = await run('bypass');
    expect(result.ok, JSON.stringify(result.details)).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.details.gateTcp).toBe('connected');
    expect(['ENOENT', 'EACCES']).toContain(result.details.unix);
    expect(String(result.details.route)).toContain('Operation not permitted');
    expect(result.details.noTicket).toBe('no-ticket');
    expect(result.details.connect).toBe('connect');
    expect(result.details.keyRead).toBe('ENOENT');
    expect(result.details.caKey).toBe('EACCES');
    expect(result.details.gateCertKey).toBe('EACCES');
    expect(result.details.fixtureKey).toBe('EACCES');
    expect(result.details.hostSocket).toBe('ENOENT');
    expect(result.details.hostRead).toBe('ENOENT');
    expect(result.details.hostWrite).toBe('WROTE');
    expect(result.details.hostWriteVisible).toBe(false);
    expect(result.details.passwd).toBe('ENOENT');
    expect(result.details.loopbackBanner).not.toBe('banner');
    expect(result.details.oldRoot).toBe('ENOENT');
    expect(result.details.proc1).toBe('ENOENT');
    expect(result.details.pageFetch).toBe('aborted');
    expect(result.details.pageForm).toBe('aborted');
    expect(result.details.pageSocket).toBe('blocked');
    expect(['aborted', 'refused']).toContain(result.details.pageWorker);
    expect(result.details.pageDns).toBe('blocked');
    expect(result.details.dnsPublic).toBe('ENETUNREACH');
    expect(result.details.quic).toBe('ENETUNREACH');
    expect(result.details.users).toBe('ENOENT');
    expect(result.details.dnsLeak).toBe(0);
    expect(result.details.egress).toBe('gate-only');
    expect(result.details.shadow).toBe('outside');
    expect(result.details.ownerKey).toBe('READ_OK');
    expect(result.details.executorOutside).toBe('not-run');
    expect(result.details.authorizerKey).toBe('EACCES');
    expect(result.details.gateKey).toBe('EACCES');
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
    expect(result.details.abortedCapture).toBe(true);
    expect(result.details.first).toBe('sent');
    expect(result.details.second).toBe('already-dispatched');
    expect(result.details.forced).toBe('consumed');
    expect(result.details.wrong).toBe('not-armed');
  });

  it('refuses an expired ticket at the executor and at the gate', async () => {
    const result = await run('expiry');
    expect(result.error, JSON.stringify(result)).toBeUndefined();
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.details.abortedCapture, JSON.stringify(result)).toBe(true);
    expect(result.details.executor, JSON.stringify(result)).toBe('expired');
    expect(result.details.gate, JSON.stringify(result)).toBe('expired');
  });

  it('refuses a revoked ticket', async () => {
    const result = await run('revoke');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('cancelled');
  });

  it('cancels a ticket when the executor records navigation before dispatch', async () => {
    const result = await run('nav-before');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('cancelled');
  });

  it('cancels a live ticket when the executor records navigation after issue', async () => {
    const result = await run('nav-after');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('cancelled');
  });

  it('refuses a rotated session and accepts a re-prepared action for the new cookie', async () => {
    const result = await run('rotate');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    expect(result.details.abortedCapture).toBe(true);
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

  it('refuses a zero cost when a task ceiling is configured', async () => {
    const result = await run('spend-ceiling');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('task');
  });

  it('refuses an approval whose expiry is past the authorizer cap', async () => {
    const result = await run('ttl-cap', { ttlMs: 600_000 });
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('ttl-exceeds-cap');
  });

  it('refuses an executor self-issued ticket', async () => {
    const result = await run('self-issue');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('no-ticket');
    expect(result.details.ignored).toBe(true);
  });

  it('refuses a second ticket for one signature and a copied approval under another id', async () => {
    const result = await run('replay');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    expect(result.reasons).toContain('already-issued');
    expect(result.reasons).toContain('untrusted-approval');
  });

  it('does not load a planted module as the authorizer or the owner', async () => {
    const result = await run('plant');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.details.actionsWrite).toBe('WROTE');
    expect(result.details.actionsEvil).toBe('WROTE');
    expect(result.details.stageWrite).not.toBe('WROTE');
    expect(result.details.parentWrite).not.toBe('WROTE');
    expect(result.details.runWrite).not.toBe('WROTE');
    expect(result.details.nodeWrite).not.toBe('WROTE');
    expect(result.details.pwned).toBe(false);
    expect(result.details.issuedCount).toBe(1);
    expect(result.details.stageHasName).toBe(false);
    expect(result.reasons).toContain('ok');
  });

  it('refuses a request that adds transfer-encoding to an authorized action', async () => {
    const result = await run('headers');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('header-rejected');
  });

  it('refuses an authorized action that adds an authorization header', async () => {
    const result = await run('auth-header');
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.reasons).toContain('header-rejected');
  });

  it('denies prohibited, private, and unapproved live requests at the gate', async () => {
    const result = await run('egress');
    expect(result.ok, JSON.stringify(result.details)).toBe(true);
    expect(result.effects).toBe(0);
    expect(result.details.prohibited).toBe('prohibited');
    expect(result.details.metadata).toBe('private-destination');
    expect(result.details.unsubscribe).toBe('needs-approval');
    expect(result.details.token).toBe('needs-approval');
    expect(result.details.worker).toBe('service-worker');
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
