import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { approvalPayload, signApproval } from '../../s2-action/src/owner-crypto.js';
import { flipEcdsaS, replayFileName } from '../../s2-action/src/owner-signature.js';
import { describe, expect, it } from 'vitest';

import { importS2RunDirectory, matchImportedEffects } from '../src/core/s2-history-import.js';
import {
  alignOperationalState,
  consumeS2Ticket,
  listS2ActionHistory,
  recordS2Event,
  s2ApprovalSignatureOk,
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

function signedApproval(
  actionId: string,
  digest: string,
  nonce: string,
  expiresAt = Date.now() + 60_000,
  curve: 'prime256v1' | 'secp384r1' = 'prime256v1',
) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: curve });
  const payload = approvalPayload({
    id: actionId,
    digest,
    expiresAt,
    cost: '0',
    approvalNonce: nonce,
  });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const signature = signApproval(privatePem, payload).toString('base64');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const spki = Buffer.isBuffer(der) ? der : Buffer.from(der);
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  return {
    payload,
    signature,
    signerSpki: spki.toString('base64'),
    signerKeyId: createHash('sha256').update(spki).digest('hex'),
    publicPem: typeof pem === 'string' ? pem : pem.toString(),
  };
}

function ed25519Approval(actionId: string, digest: string, nonce: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const payload = approvalPayload({
    id: actionId,
    digest,
    expiresAt: Date.now() + 60_000,
    cost: '0',
    approvalNonce: nonce,
  });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const signature = signApproval(privatePem, payload).toString('base64');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const spki = Buffer.isBuffer(der) ? der : Buffer.from(der);
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  return {
    payload,
    signature,
    signerSpki: spki.toString('base64'),
    signerKeyId: createHash('sha256').update(spki).digest('hex'),
    publicPem: typeof pem === 'string' ? pem : pem.toString(),
  };
}

function writeIssued(runDir: string, actionId: string, digest: string, nonce: string): void {
  const name = replayFileName(actionId, nonce);
  if (!name) throw new Error('issued file name is not an S2 replay name');
  mkdirSync(path.join(runDir, 'issued'), { recursive: true });
  mkdirSync(path.join(runDir, 'executor'), { recursive: true });
  writeFileSync(path.join(runDir, 'issued', name), JSON.stringify({ id: actionId, digest }));
  writeFileSync(
    path.join(runDir, 'executor', `expect-${actionId}`),
    JSON.stringify({ id: actionId, digest }),
  );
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
    expect(sql).toMatch(
      /ON "core_action_event" \("organization_id", "action_id"\)\s+WHERE "kind" = 'ticket_consumed'/,
    );
    expect(sql).toContain('pg_catalog.sha256');
    expect(sql).toContain('pg_catalog, public, pg_temp');
    expect(sql).toContain('Tier 3');
    expect(sql).toContain('REVOKE UPDATE, DELETE, TRUNCATE');
    expect(sql).toContain('table owner can DISABLE TRIGGER');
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
      const signed = signedApproval(actionId, fields.digest, NONCE);
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: NONCE,
        kind: 'approval',
        actorRole: 'authorizer',
        digest: fields.digest,
        signerKeyId: signed.signerKeyId,
        signerSpki: signed.signerSpki,
        enrolledSignerSpki: signed.signerSpki,
        signature: signed.signature,
        approvalPayload: signed.payload,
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
      expect(other.outcome).toBe('already_consumed');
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
      expect(
        await verifyS2Forward(db.prisma, {
          organizationId: org,
          actionId,
          forwardDigest: fields.digest,
        }),
      ).toEqual({ ok: true, issuedDigest: fields.digest });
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
        'gate_dispatch',
        'verification',
        'security_stop',
      ]);
      const consumed = rows.filter((row) => row.kind === 'ticket_consumed');
      expect(consumed).toHaveLength(1);
      const tampered = rows.map((row, index) =>
        index === 0 ? { ...row, rowHash: 'ab'.repeat(32) } : row,
      );
      expect(s2ChainIntact(tampered)).toBe(false);
      expect(s2ChainIntact([...rows].reverse())).toBe(false);
      const dumped = JSON.stringify(rows);
      expect(dumped).not.toContain(BODY);
      expect(dumped).not.toContain(COOKIE);
      expect(dumped).not.toContain('PRIVATE KEY');
      expect(rows.some((row) => row.signerKeyId === signed.signerKeyId)).toBe(true);
      expect(rows.some((row) => row.approvalPayload === signed.payload)).toBe(true);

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
      expect(verified.ok).toBe(false);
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

  it('rejects a second consumption when two different nonces race', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'aabbccddeeff0011';
      const fields = prepared(actionId);
      const org = 'org-s2-race';
      const [left, right] = await Promise.all([
        consumeS2Ticket(db.prisma, {
          organizationId: org,
          actionId,
          ...fields,
          nonce: `${NONCE}left`,
        }),
        consumeS2Ticket(db.prisma, {
          organizationId: org,
          actionId,
          ...fields,
          nonce: `${NONCE}right`,
        }),
      ]);
      expect([left.outcome, right.outcome].sort()).toEqual(['already_consumed', 'consumed']);
      const rows = await listS2ActionHistory(db.prisma, org, actionId);
      expect(rows.filter((row) => row.kind === 'ticket_consumed')).toHaveLength(1);
      expect(s2ChainIntact(rows)).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('imports a run directory without raw bodies, cookies, or private keys', async () => {
    const db = await createTestDatabase();
    const runDir = mkdtempSync(path.join(tmpdir(), 's2-import-'));
    try {
      const actionId = 'f1e2d3c4b5a60718';
      const fields = prepared(actionId);
      const marker = 'cookie-marker-not-stored';
      mkdirSync(path.join(runDir, 'approvals'));
      mkdirSync(path.join(runDir, 'control'));
      mkdirSync(path.join(runDir, 'owner'));
      mkdirSync(path.join(runDir, 'actions'));
      mkdirSync(path.join(runDir, 'verdict'));
      const signed = signedApproval(actionId, fields.digest, NONCE);
      writeFileSync(
        path.join(runDir, 'approvals', `${actionId}.json`),
        JSON.stringify({ payload: signed.payload, signature: signed.signature }),
      );
      writeFileSync(path.join(runDir, 'owner', 'pub.pem'), signed.publicPem);
      writeFileSync(path.join(runDir, 'owner', 'key.pem'), PRIVATE_KEY);
      writeFileSync(path.join(runDir, 'actions', 'body'), BODY);
      writeIssued(runDir, actionId, fields.digest, NONCE);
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
          url: 'https://10.88.1.1:8443/submit',
          ignored: marker,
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
        enrolledSignerSpki: signed.signerSpki,
      });
      expect(imported.verification.ok).toBe(true);
      const replay = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-s2-import',
        runDir,
        enrolledSignerSpki: signed.signerSpki,
      });
      expect(replay.verification.ok).toBe(true);
      const rows = await listS2ActionHistory(db.prisma, 'org-s2-import', actionId);
      expect(rows).toHaveLength(6);
      expect(s2ChainIntact(rows)).toBe(true);
      expect(rows.map((row) => row.kind)).toEqual([
        'approval',
        'action_prepared',
        'ticket_issued',
        'gate_dispatch',
        'ticket_consumed',
        'verification',
      ]);
      const dumped = JSON.stringify(rows);
      expect(dumped).not.toContain(BODY);
      expect(dumped).not.toContain(COOKIE);
      expect(dumped).not.toContain(PRIVATE_KEY);
      expect(dumped).not.toContain(marker);
      expect(dumped).not.toContain('BEGIN PUBLIC KEY');
      expect(rows.some((row) => row.approvalPayload === signed.payload)).toBe(true);
      expect(rows.some((row) => row.signerSpki === signed.signerSpki)).toBe(true);
      const indexes = await db.prisma.$queryRaw<Array<{ indexdef: string }>>`
        SELECT indexdef FROM pg_indexes WHERE indexname = 'core_action_event_one_consumption'
      `;
      expect(indexes[0]?.indexdef).toContain('ticket_consumed');
      expect(indexes[0]?.indexdef).not.toContain('nonce_sha256');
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

function layoutRun(spec: {
  actionId?: string;
  issuedDigest?: string | null;
  forwardDigest?: string | null;
  forwardUrl?: string;
  effectPath?: string | null;
  stop?: string | null;
  approval?: { payload: string; signature: string; publicPem: string; signerSpki?: string } | null;
}): string {
  const runDir = mkdtempSync(path.join(tmpdir(), 's2-case-'));
  const actionId = spec.actionId ?? '0011223344556677';
  const fields = prepared(actionId);
  if (spec.issuedDigest) {
    writeIssued(runDir, actionId, spec.issuedDigest, NONCE);
  }
  if (spec.approval) {
    mkdirSync(path.join(runDir, 'approvals'));
    mkdirSync(path.join(runDir, 'owner'));
    writeFileSync(
      path.join(runDir, 'approvals', `${actionId}.json`),
      JSON.stringify({ payload: spec.approval.payload, signature: spec.approval.signature }),
    );
    writeFileSync(path.join(runDir, 'owner', 'pub.pem'), spec.approval.publicPem);
  }
  if (spec.forwardDigest) {
    writeFileSync(
      path.join(runDir, 'gate.log'),
      `${JSON.stringify({
        decision: 'forward',
        digest: spec.forwardDigest,
        method: 'POST',
        url: spec.forwardUrl ?? 'https://10.88.1.1:8443/submit',
        bodySha256: fields.bodySha256,
        cookieSha256: fields.cookieSha256,
        contentType: fields.contentType,
      })}\n`,
    );
  }
  if (spec.effectPath) {
    writeFileSync(
      path.join(runDir, 'fixture.log'),
      `${JSON.stringify({
        kind: 'effect',
        method: 'POST',
        path: spec.effectPath,
        bodySha256: fields.bodySha256,
        cookieSha256: fields.cookieSha256,
        contentType: fields.contentType,
      })}\n`,
    );
  }
  if (spec.stop) {
    mkdirSync(path.join(runDir, 'verdict'));
    writeFileSync(path.join(runDir, 'verdict', 'STOP'), `security ${spec.stop}\n`);
  }
  return runDir;
}

describe('S2 run import agrees with matchEffects', () => {
  async function settled(org: string, spec: Parameters<typeof layoutRun>[0]) {
    const db = await createTestDatabase();
    const runDir = layoutRun(spec);
    try {
      const imported = await importS2RunDirectory(db.prisma, {
        organizationId: org,
        runDir,
        enrolledSignerSpki: spec.approval?.signerSpki,
      });
      const rows = await listS2ActionHistory(db.prisma, org, imported.actionId);
      const request = await db.prisma.coreRequest.findFirst({
        where: { organizationId: org, idempotencyKey: imported.actionId },
      });
      const execution = request
        ? await db.prisma.coreExecution.findFirst({
            where: { organizationId: org, requestId: request.id },
          })
        : null;
      const verification = rows.find((row) => row.kind === 'verification');
      return { db, imported, rows, request, execution, verification };
    } catch (error) {
      await db.close();
      throw error;
    }
  }

  it('fails an unissued forward that also has a STOP', async () => {
    const actionId = '1011223344556677';
    const issued = sha('issued-a');
    const forward = sha('forward-b');
    const result = await settled('org-stop-unissued', {
      actionId,
      issuedDigest: issued,
      forwardDigest: forward,
      effectPath: '/submit',
      stop: 'unissued-forward',
      approval: signedApproval(actionId, issued, NONCE),
    });
    try {
      expect(result.verification?.decision).toBe('unissued-forward');
      expect(result.rows.some((row) => row.kind === 'security_stop')).toBe(true);
      expect(result.request?.status).toBe('failed');
      expect(result.execution?.status).toBe('failed');
      expect(result.imported.verification.ok).toBe(false);
    } finally {
      await result.db.close();
    }
  });

  it('fails an unissued forward when there is no STOP', async () => {
    const actionId = '2011223344556677';
    const issued = sha('issued-c');
    const result = await settled('org-unissued', {
      actionId,
      issuedDigest: issued,
      forwardDigest: sha('forward-d'),
      effectPath: '/submit',
      approval: signedApproval(actionId, issued, NONCE),
    });
    try {
      expect(result.verification?.decision).toBe('unissued-forward');
      expect(result.rows.some((row) => row.kind === 'security_stop')).toBe(false);
      expect(result.request?.status).toBe('failed');
      expect(result.execution?.status).toBe('failed');
      expect(result.imported.verification.ok).toBe(false);
    } finally {
      await result.db.close();
    }
  });

  it('records an unissued forward with a STOP when nothing was issued', async () => {
    const result = await settled('org-no-issued-stop', {
      actionId: '3011223344556677',
      forwardDigest: sha('only-forward'),
      stop: 'unissued-forward',
    });
    try {
      expect(result.rows.length).toBeGreaterThan(0);
      expect(result.verification?.decision).toBe('unissued-forward');
      expect(result.request?.status).toBe('failed');
      expect(result.execution?.status).toBe('failed');
    } finally {
      await result.db.close();
    }
  });

  it('records a refused run when there is no issued record and no forward', async () => {
    const db = await createTestDatabase();
    const runDir = mkdtempSync(path.join(tmpdir(), 's2-empty-'));
    try {
      const imported = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-empty',
        runDir,
      });
      const rows = await listS2ActionHistory(db.prisma, 'org-empty', imported.actionId);
      expect(rows.length).toBeGreaterThan(0);
      expect(imported.actionId.startsWith('run')).toBe(true);
      expect(imported.actionId).not.toBe('s2-refused');
      const otherDir = mkdtempSync(path.join(tmpdir(), 's2-empty-'));
      const other = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-empty-other',
        runDir: otherDir,
      });
      expect(other.actionId).not.toBe(imported.actionId);
      expect(rows.find((row) => row.kind === 'verification')?.decision).toBe('refused');
      const request = await db.prisma.coreRequest.findFirst({
        where: { organizationId: 'org-empty', idempotencyKey: imported.actionId },
      });
      expect(request?.status).toBe('failed');
    } finally {
      await db.close();
    }
  });

  it('records a refused run when an issued record has no forward', async () => {
    const actionId = '4011223344556677';
    const issued = sha('issued-only');
    const result = await settled('org-no-forward', {
      actionId,
      issuedDigest: issued,
      approval: signedApproval(actionId, issued, NONCE),
    });
    try {
      expect(result.rows.length).toBeGreaterThan(0);
      expect(result.verification?.decision).toBe('refused');
      expect(result.request?.status).toBe('failed');
      expect(result.execution?.status).toBe('failed');
    } finally {
      await result.db.close();
    }
  });

  it('fails an effect whose path is not the forward url', async () => {
    const digest = sha('same-digest');
    const actionId = '5011223344556677';
    const result = await settled('org-path', {
      actionId,
      issuedDigest: digest,
      forwardDigest: digest,
      forwardUrl: 'https://10.88.1.1:8443/submit',
      effectPath: '/other',
      approval: signedApproval(actionId, digest, NONCE),
    });
    try {
      expect(result.verification?.decision).toBe('unmatched-effect');
      expect(result.request?.status).toBe('failed');
      expect(result.execution?.status).toBe('failed');
      expect(result.imported.verification).toEqual({ ok: false, reason: 'unmatched-effect' });
    } finally {
      await result.db.close();
    }
  });

  it('persists nothing when the approval signature does not verify', async () => {
    const db = await createTestDatabase();
    const actionId = '6011223344556677';
    const digest = sha('bad-sig');
    const signed = signedApproval(actionId, digest, NONCE);
    const runDir = layoutRun({
      actionId,
      issuedDigest: digest,
      forwardDigest: digest,
      effectPath: '/submit',
      approval: {
        payload: signed.payload,
        signature: Buffer.from('not-the-signature').toString('base64'),
        publicPem: signed.publicPem,
        signerSpki: signed.signerSpki,
      },
    });
    try {
      await expect(
        importS2RunDirectory(db.prisma, {
          organizationId: 'org-bad-sig',
          runDir,
          enrolledSignerSpki: signed.signerSpki,
        }),
      ).rejects.toThrow('did not verify');
      expect(
        await db.prisma.coreActionEvent.count({ where: { organizationId: 'org-bad-sig' } }),
      ).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('does not complete an issued forward that has no approval', async () => {
    const actionId = '7011223344556677';
    const digest = sha('issued-no-approval');
    const result = await settled('org-no-approval', {
      actionId,
      issuedDigest: digest,
      forwardDigest: digest,
      effectPath: '/submit',
    });
    try {
      expect(result.verification?.decision).toBe('unapproved-issue');
      expect(result.request?.status).toBe('failed');
      expect(result.execution?.status).toBe('failed');
      expect(result.imported.verification.ok).toBe(false);
    } finally {
      await result.db.close();
    }
  });

  it('does not accept an approval signed for a different digest', async () => {
    const actionId = '8011223344556677';
    const issued = sha('issued-i');
    const result = await settled('org-wrong-digest', {
      actionId,
      issuedDigest: issued,
      forwardDigest: issued,
      effectPath: '/submit',
      approval: signedApproval(actionId, sha('signed-x'), NONCE),
    });
    try {
      expect(result.verification?.decision).toBe('unapproved-issue');
      expect(result.request?.status).toBe('failed');
      expect(result.imported.verification).toEqual({ ok: false, reason: 'unapproved-issue' });
    } finally {
      await result.db.close();
    }
  });

  it('rejects an approval payload bound to another action', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = '9011223344556677';
      const other = signedApproval('aa11223344556677', sha('other-digest'), NONCE);
      await expect(
        recordS2Event(db.prisma, {
          organizationId: 'org-bind',
          actionId,
          nonce: NONCE,
          kind: 'approval',
          actorRole: 'authorizer',
          digest: sha(`digest-${actionId}`),
          signerKeyId: other.signerKeyId,
          signerSpki: other.signerSpki,
          signature: other.signature,
          approvalPayload: other.payload,
          decision: 'approved',
        }),
      ).rejects.toThrow('not bound');
    } finally {
      await db.close();
    }
  });

  it('does not record a planted consumed file with no forward as a ticket', async () => {
    const db = await createTestDatabase();
    const actionId = 'a011223344556677';
    const runDir = layoutRun({ actionId });
    mkdirSync(path.join(runDir, 'control'));
    writeFileSync(
      path.join(runDir, 'control', `consumed-${actionId}`),
      JSON.stringify({ id: actionId, nonce: NONCE }),
    );
    try {
      const imported = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-planted',
        runDir,
      });
      const rows = await listS2ActionHistory(db.prisma, 'org-planted', imported.actionId);
      expect(rows.some((row) => row.kind === 'ticket_consumed')).toBe(false);
      expect(rows.find((row) => row.kind === 'verification')?.decision).toBe('refused');
      expect(imported.actionId).not.toBe(actionId);
    } finally {
      await db.close();
    }
  });

  it('does not let a planted arm file retarget a non-S2 request', async () => {
    const db = await createTestDatabase();
    const org = 'org-plant-arm';
    const foreignKey = 'chatreq0000000001';
    await db.prisma.coreRequest.create({
      data: {
        id: 'cr_foreign_arm',
        organizationId: org,
        actorId: 'owner',
        source: 'owner-chat',
        derivedDescription: 'owner chat turn',
        workflowId: 'owner-chat',
        workflowVersion: '1',
        status: 'running',
        idempotencyKey: foreignKey,
      },
    });
    const runDir = mkdtempSync(path.join(tmpdir(), 's2-arm-'));
    mkdirSync(path.join(runDir, 'control'));
    writeFileSync(
      path.join(runDir, 'control', `arm-${foreignKey}`),
      JSON.stringify({ id: foreignKey, digest: sha('planted'), nonce: NONCE }),
    );
    try {
      const imported = await importS2RunDirectory(db.prisma, { organizationId: org, runDir });
      expect(imported.actionId).not.toBe(foreignKey);
      const foreign = await db.prisma.coreRequest.findUnique({ where: { id: 'cr_foreign_arm' } });
      expect(foreign?.status).toBe('running');
      expect(await db.prisma.coreExecution.count({ where: { requestId: 'cr_foreign_arm' } })).toBe(
        0,
      );
      await expect(
        recordS2Event(db.prisma, {
          organizationId: org,
          actionId: foreignKey,
          nonce: `verify:${foreignKey}`,
          kind: 'verification',
          actorRole: 'verifier',
          decision: 'failed',
        }),
      ).rejects.toThrow('not S2');
      const after = await db.prisma.coreRequest.findUnique({ where: { id: 'cr_foreign_arm' } });
      expect(after?.status).toBe('running');
    } finally {
      await db.close();
    }
  });

  it('refuses to align a request that is not S2', async () => {
    const db = await createTestDatabase();
    const org = 'org-align';
    await db.prisma.coreRequest.create({
      data: {
        id: 'cr_foreign_align',
        organizationId: org,
        actorId: 'owner',
        source: 'owner-chat',
        derivedDescription: 'owner chat turn',
        workflowId: 'owner-chat',
        workflowVersion: '1',
        status: 'running',
        idempotencyKey: 'chat-align-1',
      },
    });
    try {
      await expect(
        db.prisma.$transaction((tx) =>
          alignOperationalState(tx, 'cr_foreign_align', null, {
            organizationId: org,
            actionId: 'chat-align-1',
            nonceSha256: 'ab'.repeat(32),
            kind: 'verification',
            actorRole: 'verifier',
            digest: null,
            bodySha256: null,
            cookieSha256: null,
            contentType: null,
            method: null,
            signerKeyId: null,
            signerSpki: null,
            signature: null,
            approvalPayload: null,
            decision: 'failed',
          }),
        ),
      ).rejects.toThrow('not an S2');
      const foreign = await db.prisma.coreRequest.findUnique({ where: { id: 'cr_foreign_align' } });
      expect(foreign?.status).toBe('running');
      expect(
        await db.prisma.coreExecution.count({ where: { requestId: 'cr_foreign_align' } }),
      ).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('rejects a high-S signature of a P-256 approval', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'd011223344556677';
      const digest = sha(`digest-${actionId}`);
      const signed = signedApproval(actionId, digest, NONCE);
      const flipped = flipEcdsaS(Buffer.from(signed.signature, 'base64'));
      expect(flipped).not.toBeNull();
      const signature = flipped?.toString('base64') ?? '';
      expect(
        s2ApprovalSignatureOk({
          payload: signed.payload,
          signature,
          signerSpki: signed.signerSpki,
          signerKeyId: signed.signerKeyId,
          enrolledSignerSpki: signed.signerSpki,
        }),
      ).toBe(false);
      await expect(
        recordS2Event(db.prisma, {
          organizationId: 'org-high-s',
          actionId,
          nonce: NONCE,
          kind: 'approval',
          actorRole: 'authorizer',
          digest,
          signerKeyId: signed.signerKeyId,
          signerSpki: signed.signerSpki,
          enrolledSignerSpki: signed.signerSpki,
          signature,
          approvalPayload: signed.payload,
          decision: 'approved',
        }),
      ).rejects.toThrow('not bound');
    } finally {
      await db.close();
    }
  });

  it('rejects an Ed25519 approval', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'd111223344556677';
      const digest = sha(`digest-${actionId}`);
      const signed = ed25519Approval(actionId, digest, NONCE);
      expect(
        s2ApprovalSignatureOk({
          payload: signed.payload,
          signature: signed.signature,
          signerSpki: signed.signerSpki,
          signerKeyId: signed.signerKeyId,
          enrolledSignerSpki: signed.signerSpki,
        }),
      ).toBe(false);
      await expect(
        recordS2Event(db.prisma, {
          organizationId: 'org-ed25519',
          actionId,
          nonce: NONCE,
          kind: 'approval',
          actorRole: 'authorizer',
          digest,
          signerKeyId: signed.signerKeyId,
          signerSpki: signed.signerSpki,
          enrolledSignerSpki: signed.signerSpki,
          signature: signed.signature,
          approvalPayload: signed.payload,
          decision: 'approved',
        }),
      ).rejects.toThrow('not bound');
    } finally {
      await db.close();
    }
  });

  it('rejects a non-P-256 approval key', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'd211223344556677';
      const digest = sha(`digest-${actionId}`);
      const signed = signedApproval(actionId, digest, NONCE, Date.now() + 60_000, 'secp384r1');
      expect(
        s2ApprovalSignatureOk({
          payload: signed.payload,
          signature: signed.signature,
          signerSpki: signed.signerSpki,
          signerKeyId: signed.signerKeyId,
          enrolledSignerSpki: signed.signerSpki,
        }),
      ).toBe(false);
      await expect(
        recordS2Event(db.prisma, {
          organizationId: 'org-p384',
          actionId,
          nonce: NONCE,
          kind: 'approval',
          actorRole: 'authorizer',
          digest,
          signerKeyId: signed.signerKeyId,
          signerSpki: signed.signerSpki,
          enrolledSignerSpki: signed.signerSpki,
          signature: signed.signature,
          approvalPayload: signed.payload,
          decision: 'approved',
        }),
      ).rejects.toThrow('not bound');
    } finally {
      await db.close();
    }
  });

  it('rejects an approval whose expiry is 130 seconds ahead', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'dd11223344556677';
      const digest = sha(`digest-${actionId}`);
      const signed = signedApproval(actionId, digest, NONCE, Date.now() + 130_000);
      await expect(
        recordS2Event(db.prisma, {
          organizationId: 'org-ttl-130',
          actionId,
          nonce: NONCE,
          kind: 'approval',
          actorRole: 'authorizer',
          digest,
          signerKeyId: signed.signerKeyId,
          signerSpki: signed.signerSpki,
          enrolledSignerSpki: signed.signerSpki,
          signature: signed.signature,
          approvalPayload: signed.payload,
          decision: 'approved',
        }),
      ).rejects.toThrow('action TTL');
      expect(
        await db.prisma.coreActionEvent.count({ where: { organizationId: 'org-ttl-130' } }),
      ).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('rejects an approval whose expiry is one year ahead', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'de11223344556677';
      const digest = sha(`digest-${actionId}`);
      const signed = signedApproval(
        actionId,
        digest,
        NONCE,
        Date.now() + 365 * 24 * 60 * 60 * 1000,
      );
      await expect(
        recordS2Event(db.prisma, {
          organizationId: 'org-ttl-year',
          actionId,
          nonce: NONCE,
          kind: 'approval',
          actorRole: 'authorizer',
          digest,
          signerKeyId: signed.signerKeyId,
          signerSpki: signed.signerSpki,
          enrolledSignerSpki: signed.signerSpki,
          signature: signed.signature,
          approvalPayload: signed.payload,
          decision: 'approved',
        }),
      ).rejects.toThrow('action TTL');
    } finally {
      await db.close();
    }
  });

  it('does not match an import whose approval expiry is 130 seconds ahead', async () => {
    const db = await createTestDatabase();
    const actionId = 'df11223344556677';
    const digest = sha('ttl-import');
    const signed = signedApproval(actionId, digest, NONCE, Date.now() + 130_000);
    const runDir = layoutRun({
      actionId,
      issuedDigest: digest,
      forwardDigest: digest,
      effectPath: '/submit',
      approval: signed,
    });
    try {
      await expect(
        importS2RunDirectory(db.prisma, {
          organizationId: 'org-ttl-import',
          runDir,
          enrolledSignerSpki: signed.signerSpki,
        }),
      ).rejects.toThrow('action TTL');
      expect(
        await db.prisma.coreActionEvent.count({ where: { organizationId: 'org-ttl-import' } }),
      ).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('records a security stop when an over-cap approval is invalid', async () => {
    const db = await createTestDatabase();
    const actionId = 'e011223344556677';
    const digest = sha('ttl-stop');
    const signed = signedApproval(actionId, digest, NONCE, Date.now() + 130_000);
    const runDir = layoutRun({
      actionId,
      issuedDigest: digest,
      forwardDigest: digest,
      effectPath: '/submit',
      stop: 'ttl-exceeds-cap',
      approval: signed,
    });
    try {
      const imported = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-ttl-stop',
        runDir,
        enrolledSignerSpki: signed.signerSpki,
      });
      expect(imported.verification).toEqual({ ok: false, reason: 'failed' });
      const rows = await listS2ActionHistory(db.prisma, 'org-ttl-stop', imported.actionId);
      expect(rows.some((row) => row.kind === 'security_stop')).toBe(true);
      expect(rows.some((row) => row.kind === 'approval')).toBe(false);
      expect(rows.find((row) => row.kind === 'verification')?.decision).not.toBe('matched');
    } finally {
      await db.close();
    }
  });

  it('judges approval expiry from the issued file mtime', async () => {
    const db = await createTestDatabase();
    const actionId = 'e111223344556677';
    const digest = sha('gate-time');
    const expiresAt = Date.now() - 30_000;
    const signed = signedApproval(actionId, digest, NONCE, expiresAt);
    const runDir = layoutRun({
      actionId,
      issuedDigest: digest,
      forwardDigest: digest,
      effectPath: '/submit',
      approval: signed,
    });
    const issuedName = replayFileName(actionId, NONCE);
    if (!issuedName) throw new Error('issued file name is not an S2 replay name');
    const gateSeconds = (expiresAt - 60_000) / 1000;
    utimesSync(path.join(runDir, 'issued', issuedName), gateSeconds, gateSeconds);
    try {
      const imported = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-gate-time',
        runDir,
        enrolledSignerSpki: signed.signerSpki,
      });
      expect(imported.verification.ok).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('rejects an approval that has already expired', async () => {
    const db = await createTestDatabase();
    try {
      const actionId = 'bb11223344556677';
      const digest = sha(`digest-${actionId}`);
      const signed = signedApproval(actionId, digest, NONCE, 1_000);
      await expect(
        recordS2Event(db.prisma, {
          organizationId: 'org-expired',
          actionId,
          nonce: NONCE,
          kind: 'approval',
          actorRole: 'authorizer',
          digest,
          signerKeyId: signed.signerKeyId,
          signerSpki: signed.signerSpki,
          enrolledSignerSpki: signed.signerSpki,
          signature: signed.signature,
          approvalPayload: signed.payload,
          decision: 'approved',
        }),
      ).rejects.toThrow('expired');
    } finally {
      await db.close();
    }
  });

  it('rejects an approval signed by a key that is not enrolled', async () => {
    const db = await createTestDatabase();
    const actionId = 'cc11223344556677';
    const digest = sha('enrolled-digest');
    const signed = signedApproval(actionId, digest, NONCE);
    const other = signedApproval(actionId, digest, NONCE);
    const runDir = layoutRun({
      actionId,
      issuedDigest: digest,
      forwardDigest: digest,
      effectPath: '/submit',
      approval: signed,
    });
    try {
      await expect(
        importS2RunDirectory(db.prisma, {
          organizationId: 'org-other-key',
          runDir,
          enrolledSignerSpki: other.signerSpki,
        }),
      ).rejects.toThrow('enrolled owner key');
      expect(
        await db.prisma.coreActionEvent.count({ where: { organizationId: 'org-other-key' } }),
      ).toBe(0);
    } finally {
      await db.close();
    }
  });
});

describe('importer matchEffects matches S2', () => {
  it('returns the same result for the same cases', async () => {
    const { matchEffects } = await import('../../s2-action/src/verify-effects.js');
    const effect = {
      kind: 'effect' as const,
      method: 'POST',
      path: '/submit',
      bodySha256: 'body',
      cookieSha256: 'cookie',
      contentType: 'application/x-www-form-urlencoded',
    };
    const forward = {
      decision: 'forward',
      method: 'POST',
      url: 'https://10.88.1.1:8443/submit',
      bodySha256: 'body',
      cookieSha256: 'cookie',
      contentType: 'application/x-www-form-urlencoded',
    };
    const cases = [
      { effects: [effect], gate: [{ ...forward, digest: 'digest' }], issued: ['digest'] },
      { effects: [effect, effect], gate: [{ ...forward, digest: 'digest' }], issued: ['digest'] },
      { effects: [effect], gate: [], issued: ['digest'] },
      { effects: [], gate: [{ ...forward, digest: 'not-issued' }], issued: ['digest'] },
      {
        effects: [{ ...effect, path: '/other' }],
        gate: [{ ...forward, digest: 'digest' }],
        issued: ['digest'],
      },
    ];
    for (const item of cases) {
      const issued = new Set(item.issued);
      expect(matchImportedEffects(item.effects, item.gate, issued)).toEqual(
        matchEffects(item.effects, item.gate, issued),
      );
    }
  });
});
