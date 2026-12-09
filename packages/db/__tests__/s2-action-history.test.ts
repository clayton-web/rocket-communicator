import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { importS2RunDirectory } from '../src/core/s2-history-import.js';
import {
  consumeS2Ticket,
  listS2ActionHistory,
  recordS2Event,
  s2ChainIntact,
  verifyS2Forward,
} from '../src/core/s2-history.js';
import { createTestDatabase } from '../src/testing.js';

const migrationPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../prisma/migrations/20261209230000_s2_action_history/migration.sql',
);

function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

const BODY = 'field=s2-secret-body-value';
const COOKIE = 'sid=s2-secret-cookie-v1';
const NONCE = 'b'.repeat(64);
const PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\nsecret-key-material\n-----END PRIVATE KEY-----\n';
const PUBLIC_KEY =
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n-----END PUBLIC KEY-----\n';

function prepared(actionId: string) {
  return {
    digest: sha(`digest-${actionId}`),
    bodySha256: sha(BODY),
    cookieSha256: sha(COOKIE),
    contentType: 'application/x-www-form-urlencoded',
    method: 'POST' as const,
  };
}

describe('S2 action history migration', () => {
  const sql = readFileSync(migrationPath, 'utf8');

  it('adds one append-only table and does not alter communicator tables', () => {
    expect(sql).toContain('CREATE TABLE "core_action_event"');
    expect(sql).toContain('core_action_event_one_consumption');
    expect(sql).toContain('WHERE "kind" = \'ticket_consumed\'');
    expect(sql).toContain('core_action_event is append-only');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('s2_executor');
    expect(sql).toContain('WITH CHECK ("kind" = \'action_prepared\')');
    expect(sql).not.toMatch(/CREATE\s+EXTENSION/i);
    expect(sql).not.toMatch(/DROP\s+TABLE/i);
    expect(sql).not.toMatch(/REFERENCES/i);
    expect(sql).not.toMatch(/"cookie"\s+VARCHAR/i);
    expect(sql).not.toMatch(/"body"\s+VARCHAR/i);
    expect(sql).not.toMatch(/ALTER\s+TABLE\s+"(?!core_action_event")/);
  });
});

describe('S2 action history on PGlite', () => {
  it('appends a hash chain, reuses core rows, and refuses a second consumption', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'a1b2c3d4e5f60718';
      const fields = prepared(actionId);
      const org = 'org-s2-history';
      const common = { organizationId: org, actionId, ...fields };
      await recordS2Event(db.prisma, {
        ...common,
        nonce: `prepare:${actionId}`,
        kind: 'action_prepared',
        actorRole: 'authorizer',
      });
      const again = await recordS2Event(db.prisma, {
        ...common,
        nonce: `prepare:${actionId}`,
        kind: 'action_prepared',
        actorRole: 'authorizer',
      });
      expect(again.created).toBe(false);
      await expect(
        recordS2Event(db.prisma, {
          ...common,
          digest: sha('other-digest'),
          nonce: `prepare:${actionId}`,
          kind: 'action_prepared',
          actorRole: 'authorizer',
        }),
      ).rejects.toThrow('different material');
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: NONCE,
        kind: 'approval',
        actorRole: 'authorizer',
        digest: fields.digest,
        signerKeyId: sha(PUBLIC_KEY),
        signature: Buffer.from('ed25519-signature-bytes').toString('base64'),
        decision: 'approved',
      });
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: NONCE,
        kind: 'ticket_issued',
        actorRole: 'authorizer',
        digest: fields.digest,
        decision: 'issued',
      });
      const first = await consumeS2Ticket(db.prisma, { ...common, nonce: NONCE });
      const second = await consumeS2Ticket(db.prisma, { ...common, nonce: NONCE });
      expect(first.outcome).toBe('consumed');
      expect(second.outcome).toBe('already_consumed');
      const other = await consumeS2Ticket(db.prisma, { ...common, nonce: `${NONCE}c` });
      expect(other.outcome).toBe('consumed');
      await recordS2Event(db.prisma, {
        ...common,
        nonce: NONCE,
        kind: 'gate_dispatch',
        actorRole: 'gate',
        decision: 'forward',
      });
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: `verify:${actionId}`,
        kind: 'verification',
        actorRole: 'verifier',
        digest: fields.digest,
        decision: 'matched',
      });
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: 'stop:unissued-forward',
        kind: 'security_stop',
        actorRole: 'verifier',
        decision: 'unissued-forward',
      });

      const rows = await listS2ActionHistory(db.prisma, org, actionId);
      expect(s2ChainIntact(rows)).toBe(true);
      expect(rows.map((row) => row.kind)).toEqual([
        'action_prepared',
        'approval',
        'ticket_issued',
        'ticket_consumed',
        'ticket_consumed',
        'gate_dispatch',
        'verification',
        'security_stop',
      ]);
      const consumed = rows.filter((row) => row.kind === 'ticket_consumed');
      expect(new Set(consumed.map((row) => row.nonceSha256)).size).toBe(2);
      const dumped = JSON.stringify(rows);
      expect(dumped).not.toContain(BODY);
      expect(dumped).not.toContain(COOKIE);
      expect(dumped).not.toContain(NONCE);
      expect(dumped).not.toContain('PRIVATE KEY');
      expect(dumped).toContain(sha(PUBLIC_KEY));

      const request = await db.prisma.coreRequest.findFirst({
        where: { organizationId: org, idempotencyKey: actionId },
      });
      expect(request?.workflowId).toBe('s2-action');
      expect(request?.derivedDescription).toBe(`s2-action ${actionId}`);
      const execution = await db.prisma.coreExecution.findFirst({
        where: { organizationId: org, requestId: request?.id },
      });
      expect(execution?.verificationReference).toBe(fields.digest);
      expect(execution?.method).toBe('browser-deterministic');
      const audit = await db.prisma.coreAuditEvent.findFirst({
        where: { organizationId: org, action: 'security_stop' },
      });
      expect(audit?.note).toBe('s2 security stop unissued-forward');
      expect(audit?.note).not.toContain(BODY);
      const approvals = await db.prisma.coreApproval.count({
        where: { organizationId: org },
      });
      expect(approvals).toBe(0);

      const verified = await verifyS2Forward(db.prisma, {
        organizationId: org,
        actionId,
        forwardDigest: fields.digest,
      });
      expect(verified).toEqual({ ok: true, issuedDigest: fields.digest });
      const executorDigest = sha('executor-claim');
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId: 'c1d2e3f4a5b60718',
        nonce: 'prepare:executor-claim',
        kind: 'action_prepared',
        actorRole: 'executor',
        digest: executorDigest,
        bodySha256: sha(BODY),
        cookieSha256: sha(COOKIE),
        contentType: 'application/json',
        method: 'POST',
      });
      const unissued = await verifyS2Forward(db.prisma, {
        organizationId: org,
        actionId: 'c1d2e3f4a5b60718',
        forwardDigest: executorDigest,
      });
      expect(unissued).toEqual({ ok: false, reason: 'unissued-forward' });

      await expect(
        recordS2Event(db.prisma, {
          organizationId: org,
          actionId,
          nonce: `${NONCE}d`,
          kind: 'approval',
          actorRole: 'executor',
          digest: fields.digest,
          signerKeyId: sha(PUBLIC_KEY),
          signature: Buffer.from('ed25519-signature-bytes').toString('base64'),
          decision: 'approved',
        }),
      ).rejects.toThrow('cannot record approval');

      const target = rows[0];
      if (!target) throw new Error('missing chain row');
      await expect(
        db.prisma.coreActionEvent.update({
          where: { id: target.id },
          data: { decision: 'tampered' },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(db.prisma.coreActionEvent.delete({ where: { id: target.id } })).rejects.toThrow(
        /append-only/,
      );

      await expect(
        recordS2Event(db.prisma, {
          ...common,
          nonce: `${NONCE}e`,
          kind: 'action_prepared',
          actorRole: 'authorizer',
          digest: BODY,
        }),
      ).rejects.toThrow('sha256');
    } finally {
      await db.close();
    }
  });

  it('imports a run directory without raw bodies, cookies, nonces, or private keys', async () => {
    const db = await createTestDatabase();
    const runDir = mkdtempSync(path.join(tmpdir(), 's2-import-'));
    try {
      const actionId = 'f1e2d3c4b5a60718';
      const fields = prepared(actionId);
      const marker = 'cookie-marker-not-stored';
      mkdirSync(path.join(runDir, 'approvals'));
      mkdirSync(path.join(runDir, 'issued'));
      mkdirSync(path.join(runDir, 'control'));
      mkdirSync(path.join(runDir, 'owner'));
      mkdirSync(path.join(runDir, 'actions'));
      mkdirSync(path.join(runDir, 'verdict'));
      const payload = ['S2-OWNER-V2', actionId, fields.digest, '1000', '0', NONCE, ''].join('\n');
      writeFileSync(
        path.join(runDir, 'approvals', `${actionId}.json`),
        JSON.stringify({
          payload,
          signature: Buffer.from('ed25519-signature-bytes').toString('base64'),
        }),
      );
      writeFileSync(path.join(runDir, 'owner', 'pub.pem'), PUBLIC_KEY);
      writeFileSync(path.join(runDir, 'owner', 'key.pem'), PRIVATE_KEY);
      writeFileSync(path.join(runDir, 'actions', 'body'), BODY);
      writeFileSync(
        path.join(runDir, 'issued', sha('signature')),
        JSON.stringify({ id: actionId, digest: fields.digest }),
      );
      writeFileSync(
        path.join(runDir, 'control', `consumed-${actionId}`),
        JSON.stringify({ id: actionId, nonce: NONCE }),
      );
      writeFileSync(
        path.join(runDir, 'gate.log'),
        `${JSON.stringify({
          decision: 'forward',
          reason: 'forward',
          digest: fields.digest,
          method: 'POST',
          url: `https://10.88.1.1:8443/submit?${marker}`,
          bodySha256: fields.bodySha256,
          cookieSha256: fields.cookieSha256,
          contentType: fields.contentType,
        })}\n`,
      );
      writeFileSync(
        path.join(runDir, 'fixture.log'),
        `${JSON.stringify({
          kind: 'effect',
          method: 'POST',
          path: '/submit',
          bodySha256: fields.bodySha256,
          cookieSha256: fields.cookieSha256,
          contentType: fields.contentType,
        })}\n`,
      );
      const imported = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-s2-import',
        runDir,
      });
      expect(imported.verification.ok).toBe(true);
      const replay = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-s2-import',
        runDir,
      });
      expect(replay.verification.ok).toBe(true);
      const rows = await listS2ActionHistory(db.prisma, 'org-s2-import', actionId);
      expect(rows).toHaveLength(6);
      expect(s2ChainIntact(rows)).toBe(true);
      expect(rows.map((row) => row.kind)).toEqual([
        'action_prepared',
        'approval',
        'ticket_issued',
        'ticket_consumed',
        'gate_dispatch',
        'verification',
      ]);
      const dumped = JSON.stringify(rows);
      expect(dumped).not.toContain(BODY);
      expect(dumped).not.toContain(COOKIE);
      expect(dumped).not.toContain(NONCE);
      expect(dumped).not.toContain(PRIVATE_KEY);
      expect(dumped).not.toContain(marker);
      expect(dumped).not.toContain(PUBLIC_KEY);
      const indexes = await db.prisma.$queryRaw<Array<{ indexdef: string }>>`
        SELECT indexdef FROM pg_indexes WHERE indexname = 'core_action_event_one_consumption'
      `;
      expect(indexes[0]?.indexdef).toContain('ticket_consumed');
      const roles = await db.prisma.$queryRaw<
        Array<{ rolname: string; rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean }>
      >`
        SELECT rolname, rolcanlogin, rolsuper, rolbypassrls
        FROM pg_roles
        WHERE rolname IN ('s2_authorizer', 's2_executor', 's2_gate', 's2_verifier')
        ORDER BY rolname
      `;
      expect(roles).toHaveLength(4);
      expect(roles.every((role) => !role.rolcanlogin && !role.rolsuper && !role.rolbypassrls)).toBe(
        true,
      );
    } finally {
      await db.close();
    }
  });
});
