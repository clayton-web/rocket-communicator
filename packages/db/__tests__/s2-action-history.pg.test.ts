/**
 * Real PostgreSQL concurrency and role grants for S2 action history.
 * Skipped unless AICAA_PG_CONCURRENCY_URL is a loopback database with migrations applied.
 */
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPrismaClient, type DbClient } from '../src/client/create-prisma-client.js';
import { consumeS2Ticket, listS2ActionHistory, s2ChainIntact } from '../src/core/s2-history.js';

const RAW_URL = process.env.AICAA_PG_CONCURRENCY_URL;

function assertLoopback(raw: string): string {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
    throw new Error(`AICAA_PG_CONCURRENCY_URL must be loopback, got ${url.hostname}.`);
  }
  return raw;
}

function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

describe.skipIf(!RAW_URL)('S2 action history on PostgreSQL', () => {
  let url = '';
  const clients: DbClient[] = [];

  beforeAll(() => {
    url = assertLoopback(RAW_URL ?? '');
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  function client(): DbClient {
    const created = createPrismaClient(url);
    clients.push(created);
    return created;
  }

  it('lets one of two concurrent consumptions win', async () => {
    const left = client();
    const right = client();
    const stamp = randomBytes(8).toString('hex');
    const organizationId = `s2c${stamp}`;
    const actionId = `act${stamp}`;
    const nonce = `dispatch${stamp}aaaaaaaa`;
    const fields = {
      organizationId,
      actionId,
      nonce,
      digest: sha(`digest-${stamp}`),
      bodySha256: sha(`body-${stamp}`),
      cookieSha256: sha(`cookie-${stamp}`),
      contentType: 'application/json',
      method: 'POST' as const,
    };
    const [first, second] = await Promise.all([
      consumeS2Ticket(left, fields),
      consumeS2Ticket(right, fields),
    ]);
    const outcomes = [first.outcome, second.outcome].sort();
    expect(outcomes).toEqual(['already_consumed', 'consumed']);
    const rows = await listS2ActionHistory(left, organizationId, actionId);
    expect(rows.filter((row) => row.kind === 'ticket_consumed')).toHaveLength(1);
    expect(s2ChainIntact(rows)).toBe(true);
    const dumped = JSON.stringify(rows);
    expect(dumped).not.toContain(nonce);
    const winner = rows.find((row) => row.kind === 'ticket_consumed');
    if (!winner) throw new Error('missing consumption row');
    await expect(
      left.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, decision
        ) VALUES (
          ${`s2e_second_${stamp}`}, ${organizationId}, ${winner.requestId}, ${actionId},
          ${sha(`${nonce}-other`)}, 'ticket_consumed', 'gate',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${fields.digest}, 'consumed'
        )
      `,
    ).rejects.toThrow(/already exists|unique|duplicate/i);
  });

  it('lets one of two consumptions win when the nonces differ', async () => {
    const left = client();
    const right = client();
    const stamp = randomBytes(8).toString('hex');
    const organizationId = `s2d${stamp}`;
    const actionId = `dif${stamp}`;
    const digest = sha(`digest-${stamp}`);
    const common = {
      organizationId,
      actionId,
      digest,
      bodySha256: sha(`body-${stamp}`),
      cookieSha256: sha(`cookie-${stamp}`),
      contentType: 'application/json',
      method: 'POST' as const,
    };
    const [first, second] = await Promise.all([
      consumeS2Ticket(left, { ...common, nonce: `left${stamp}aaaaaaaa` }),
      consumeS2Ticket(right, { ...common, nonce: `right${stamp}bbbbbbbb` }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['already_consumed', 'consumed']);
    const rows = await listS2ActionHistory(left, organizationId, actionId);
    expect(rows.filter((row) => row.kind === 'ticket_consumed')).toHaveLength(1);
    expect(s2ChainIntact(rows)).toBe(true);
  });

  it('enforces role grants for approvals and keeps the chain append-only', async () => {
    const db = client();
    const stamp = randomBytes(8).toString('hex');
    const organizationId = `s2r${stamp}`;
    const actionId = `role${stamp}`;
    const digest = sha(`role-${stamp}`);
    const signer = sha(`signer-${stamp}`);
    const signature = Buffer.from(`sig-${stamp}-0123456789`).toString('base64');
    const nonceHash = sha(`approval-${stamp}`);

    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE s2_executor`;
        await tx.$executeRaw`
          INSERT INTO core_action_event (
            id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
            seq, prev_hash, row_hash, digest, signer_key_id, signer_spki, signature,
            approval_payload, decision
          ) VALUES (
            ${`s2e_deny_${stamp}`}, ${organizationId}, ${`req_${stamp}`}, ${actionId},
            ${nonceHash}, 'approval', 'authorizer',
            0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, ${signer},
            ${Buffer.from(`spki-${stamp}`).toString('base64')}, ${signature},
            ${`payload-${stamp}`}, 'approved'
          )
        `;
      }),
    ).rejects.toThrow(/row-level security/);

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE s2_executor`;
      await tx.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, body_sha256, cookie_sha256, content_type, method
        ) VALUES (
          ${`s2e_ok_${stamp}`}, ${organizationId}, ${`req_${stamp}`}, ${actionId},
          ${sha(`prepare-${stamp}`)}, 'action_prepared', 'executor',
          0, ${'0'.repeat(32)}, ${'0'.repeat(32)}, ${digest}, ${sha('body')}, ${sha('cookie')},
          'application/json', 'POST'
        )
      `;
    });

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE s2_authorizer`;
      await tx.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, signer_key_id, signer_spki, signature,
          approval_payload, decision
        ) VALUES (
          ${`s2e_appr_${stamp}`}, ${organizationId}, ${`req_${stamp}`}, ${actionId},
          ${nonceHash}, 'approval', 'authorizer',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, ${signer},
          ${Buffer.from(`spki-${stamp}`).toString('base64')}, ${signature},
          ${`payload-${stamp}`}, 'approved'
        )
      `;
    });

    const rows = await listS2ActionHistory(db, organizationId, actionId);
    expect(rows.map((row) => row.kind)).toEqual(['action_prepared', 'approval']);
    expect(s2ChainIntact(rows)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('PRIVATE KEY');
    await expect(
      db.$executeRaw`UPDATE core_action_event SET decision = 'tampered' WHERE action_id = ${actionId}`,
    ).rejects.toThrow(/append-only/);
  });

  it('grants rocket_runner a prepared insert and denies approval, mutation, other tables, and a client clock', async () => {
    const db = client();
    const stamp = randomBytes(8).toString('hex');
    const organizationId = `run${stamp}`;
    const actionId = `act${stamp}`;
    const requestId = `req${stamp}`;
    const digest = sha(`runner-${stamp}`);
    const past = new Date('2000-01-01T00:00:00.000Z');
    // rocket_runner writes only in the organization the owner bound it to.
    await db.$executeRaw`
      INSERT INTO execution_runner_org (role_name, organization_id)
      VALUES ('rocket_runner', ${organizationId})
      ON CONFLICT (role_name) DO UPDATE SET organization_id = EXCLUDED.organization_id
    `;

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE rocket_runner`;
      await tx.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, body_sha256, cookie_sha256, content_type,
          method, decision, recorded_at
        ) VALUES (
          ${`s2e_run_${stamp}`}, ${organizationId}, ${requestId}, ${actionId},
          ${sha(`nonce-${stamp}`)}, 'action_prepared', 'executor',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, ${sha('body')}, ${sha('cookie')},
          'application/json', 'POST', ${requestId}, ${past}
        )
      `;
    });
    const stored = await db.coreActionEvent.findFirst({
      where: { organizationId, actionId, kind: 'action_prepared' },
    });
    if (!stored) throw new Error('runner prepared row was not inserted');
    expect(Date.now() - stored.recordedAt.getTime()).toBeLessThan(15_000);
    expect(stored.recordedAt.getUTCFullYear()).toBeGreaterThan(2000);

    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE rocket_runner`;
        await tx.$executeRaw`
          INSERT INTO core_action_event (
            id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
            seq, prev_hash, row_hash, digest, signer_key_id, signer_spki, signature,
            approval_payload, decision
          ) VALUES (
            ${`s2e_run_appr_${stamp}`}, ${organizationId}, ${requestId}, ${actionId},
            ${sha(`appr-${stamp}`)}, 'approval', 'authorizer',
            0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, ${sha('key')},
            ${Buffer.from(`spki-${stamp}`).toString('base64')},
            ${Buffer.from(`sig-${stamp}-0123456789`).toString('base64')},
            ${'payload'}, 'approved'
          )
        `;
      }),
    ).rejects.toThrow(/row-level security|permission denied/i);

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE rocket_runner`;
      await tx.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, decision
        ) VALUES (
          ${`s2e_run_out_${stamp}`}, ${organizationId}, ${requestId}, ${actionId},
          ${sha(`out-${stamp}`)}, 'consequential_outcome', 'executor',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'dispatched'
        )
      `;
    });
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE rocket_runner`;
        await tx.$executeRaw`
          INSERT INTO core_action_event (
            id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
            seq, prev_hash, row_hash, digest, decision
          ) VALUES (
            ${`s2e_run_rel_${stamp}`}, ${organizationId}, ${requestId}, ${actionId},
            ${sha(`rel-${stamp}`)}, 'consequential_outcome', 'executor',
            0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'released'
          )
        `;
      }),
    ).rejects.toThrow(/cannot change/);

    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE rocket_runner`;
        await tx.$executeRaw`UPDATE core_action_event SET decision = 'tampered' WHERE action_id = ${actionId}`;
      }),
    ).rejects.toThrow(/permission denied|append-only/i);
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE rocket_runner`;
        await tx.$executeRaw`DELETE FROM core_action_event WHERE action_id = ${actionId}`;
      }),
    ).rejects.toThrow(/permission denied|append-only/i);
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE rocket_runner`;
        await tx.$executeRaw`SELECT id FROM recipients LIMIT 1`;
      }),
    ).rejects.toThrow(/permission denied/i);
    await db.$executeRaw`
      DELETE FROM execution_runner_org
      WHERE role_name = 'rocket_runner' AND organization_id = ${organizationId}
    `;
  });

  it('refuses release after gate evidence and consumption after release', async () => {
    const db = client();
    const stamp = randomBytes(8).toString('hex');
    const organizationId = `rev${stamp}`;
    const gated = `g${stamp}`.slice(0, 16);
    const released = `r${stamp}`.slice(0, 16);
    const digest = sha(`review-${stamp}`);
    const requestId = `req${stamp}`;

    await db.$executeRaw`
      INSERT INTO core_action_event (
        id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
        seq, prev_hash, row_hash, digest, method, decision
      ) VALUES (
        ${`s2e_gate_${stamp}`}, ${organizationId}, ${requestId}, ${gated},
        ${sha(`gate-${stamp}`)}, 'gate_dispatch', 'gate',
        0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'POST', 'forward'
      )
    `;
    await expect(
      db.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, decision
        ) VALUES (
          ${`s2e_rel_${stamp}`}, ${organizationId}, ${requestId}, ${gated},
          ${sha(`rel-${stamp}`)}, 'consequential_outcome', 'executor',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'released'
        )
      `,
    ).rejects.toThrow(/gate evidence/);

    await db.$executeRaw`
      INSERT INTO core_action_event (
        id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
        seq, prev_hash, row_hash, digest, decision
      ) VALUES (
        ${`s2e_open_${stamp}`}, ${organizationId}, ${requestId}, ${released},
        ${sha(`open-${stamp}`)}, 'consequential_outcome', 'executor',
        0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'released'
      )
    `;
    await expect(
      db.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, decision
        ) VALUES (
          ${`s2e_use_${stamp}`}, ${organizationId}, ${requestId}, ${released},
          ${sha(`use-${stamp}`)}, 'ticket_consumed', 'gate',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'consumed'
        )
      `,
    ).rejects.toThrow(/released action/);
    await expect(
      db.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, method, decision
        ) VALUES (
          ${`s2e_fwd_${stamp}`}, ${organizationId}, ${requestId}, ${released},
          ${sha(`fwd-${stamp}`)}, 'gate_dispatch', 'gate',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'POST', 'forward'
        )
      `,
    ).rejects.toThrow(/released action/);
    await expect(
      db.$executeRaw`
        INSERT INTO core_action_event (
          id, organization_id, request_id, action_id, nonce_sha256, kind, actor_role,
          seq, prev_hash, row_hash, digest, decision
        ) VALUES (
          ${`s2e_done_${stamp}`}, ${organizationId}, ${requestId}, ${released},
          ${sha(`done-${stamp}`)}, 'consequential_outcome', 'executor',
          0, ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${digest}, 'completed_verified'
        )
      `,
    ).rejects.toThrow(/verifier|check constraint|outcome_check/i);
  });
});
