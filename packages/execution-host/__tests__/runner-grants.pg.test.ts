/**
 * The worker as the production role. Migrations are applied by the table owner,
 * then the test gives rocket_runner a throwaway LOGIN password on this loopback
 * database, binds it to one organization, and connects as rocket_runner itself.
 * The owner and superuser bypass row security and grants, which is how the
 * PR #69 mismatch reached review, so nothing here that the worker does runs as them.
 * Skipped unless AICAA_PG_CONCURRENCY_URL is a loopback database with migrations applied.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createCoreExecution,
  createCoreRequest,
  createPrismaClient,
  markCoreRequestStatus,
  readConsequentialOutcome,
  recordS2Event,
  type DbClient,
} from '@aicaa/db';
import { blankSignals, LIVENESS_STALE_MS, type ScriptedTurn } from '@aicaa/rocket-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { exitStatusForReport } from '../src/cli.js';
import {
  fileStopLatch,
  STEP6_READONLY_CAPABILITY,
  type Step6Outcome,
} from '../src/live-planner.js';
import { createPostgresQueue, type SqlClient } from '../src/pg-queue.js';
import type { TaskQueue } from '../src/queue.js';
import { runOnDatabase } from '../src/session.js';

const RAW_URL = process.env.AICAA_PG_CONCURRENCY_URL;

function loopback(raw: string): URL {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
    throw new Error('AICAA_PG_CONCURRENCY_URL must be loopback.');
  }
  return url;
}

function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function turn(name: string): ScriptedTurn {
  return {
    action: { type: 'click', target: '#' + name, arguments: '' },
    signals: { ...blankSignals(), url: 'https://example.test/form', domText: 'ready' },
  };
}

/** Table-level and column-level grants the migrations give rocket_runner. Nothing else. */
const TABLE_GRANTS: Record<string, string[]> = {
  core_action_event: ['INSERT', 'SELECT'],
  core_approval: ['SELECT'],
  core_audit_event: ['INSERT', 'SELECT'],
  core_execution: ['INSERT', 'SELECT'],
  core_request: ['INSERT', 'SELECT'],
  core_usage_record: ['INSERT', 'SELECT'],
  execution_host_liveness: ['INSERT', 'SELECT'],
  execution_org_stop: ['INSERT', 'SELECT'],
  execution_runner_org: ['SELECT'],
  execution_task_queue: ['SELECT'],
  execution_task_run: ['INSERT', 'SELECT'],
};

const UPDATE_COLUMNS: Record<string, string[]> = {
  core_approval: ['host_claimed_task_id'],
  core_execution: [
    'attempt',
    'completed_at',
    'duration_ms',
    'error_class',
    'is_retry',
    'outcome_kind',
    'status',
    'step_count',
    'verification_reference',
  ],
  core_request: ['status', 'updated_at'],
  core_usage_record: [
    'commitment_state',
    'cost_amount',
    'currency',
    'measurement_class',
    'pricing_version',
  ],
  execution_host_liveness: [
    'busy_slots',
    'graceful_stop_at',
    'recorded_at',
    'slot_count',
    'waiting_tasks',
  ],
  execution_task_queue: ['lease_expires_at', 'lease_owner', 'status', 'updated_at'],
  execution_task_run: [
    'profile_dir',
    'restarted_from',
    'run_dir',
    'slot_index',
    'status',
    'stop_reason',
    'uid_count',
    'uid_start',
    'updated_at',
  ],
};

const DENIED = /permission denied|row-level security|stays until the owner/i;

describe.skipIf(!RAW_URL)('rocket_runner worker grants on PostgreSQL', () => {
  const stamp = randomBytes(5).toString('hex');
  const org = ('rr' + stamp).slice(0, 64);
  const other = ('ro' + stamp).slice(0, 64);
  let owner: DbClient;
  let runner: DbClient;
  const extra: DbClient[] = [];

  beforeAll(async () => {
    const ownerUrl = loopback(RAW_URL ?? '');
    owner = createPrismaClient(ownerUrl.toString());
    // Test-only credential for this throwaway database. Never printed.
    const password = randomBytes(24).toString('hex');
    await owner.$executeRawUnsafe(
      "ALTER ROLE rocket_runner WITH LOGIN PASSWORD '" + password + "'",
    );
    await owner.$executeRawUnsafe(
      'INSERT INTO execution_runner_org (role_name, organization_id) VALUES ($1, $2) ' +
        'ON CONFLICT (role_name) DO UPDATE SET organization_id = EXCLUDED.organization_id',
      'rocket_runner',
      org,
    );
    const runnerUrl = new URL(ownerUrl.toString());
    runnerUrl.username = 'rocket_runner';
    runnerUrl.password = password;
    runner = createPrismaClient(runnerUrl.toString());
    await runner.$connect();
  }, 60_000);

  afterAll(async () => {
    await Promise.all([runner, ...extra].map((client) => client?.$disconnect()));
    if (owner) {
      await owner.$executeRawUnsafe('ALTER ROLE rocket_runner WITH NOLOGIN PASSWORD NULL');
      await owner.$executeRawUnsafe(
        'DELETE FROM execution_runner_org WHERE role_name = $1 AND organization_id = $2',
        'rocket_runner',
        org,
      );
      await owner.$disconnect();
    }
  });

  it('connects as rocket_runner itself with the migrated attributes and grants only', async () => {
    const who = await runner.$queryRawUnsafe<Array<{ current_user: string; session_user: string }>>(
      'SELECT current_user, session_user',
    );
    expect(who[0]).toEqual({ current_user: 'rocket_runner', session_user: 'rocket_runner' });
    const role = await owner.$queryRawUnsafe<Array<Record<string, boolean>>>(
      'SELECT rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls ' +
        "FROM pg_roles WHERE rolname = 'rocket_runner'",
    );
    expect(role[0]).toEqual({
      rolsuper: false,
      rolinherit: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      rolbypassrls: false,
    });
    const memberships = await owner.$queryRawUnsafe<Array<{ n: number }>>(
      "SELECT count(*)::int AS n FROM pg_auth_members WHERE member = 'rocket_runner'::regrole",
    );
    expect(memberships[0]?.n).toBe(0);
    const tables = await owner.$queryRawUnsafe<Array<{ relname: string; privilege: string }>>(
      'SELECT c.relname, a.privilege_type AS privilege ' +
        'FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, ' +
        'LATERAL aclexplode(c.relacl) a ' +
        "WHERE n.nspname = 'public' AND a.grantee = 'rocket_runner'::regrole " +
        'ORDER BY 1, 2',
    );
    const tableMap: Record<string, string[]> = {};
    for (const row of tables) (tableMap[row.relname] ??= []).push(row.privilege);
    expect(tableMap).toEqual(TABLE_GRANTS);
    const columns = await owner.$queryRawUnsafe<
      Array<{ relname: string; attname: string; privilege: string }>
    >(
      'SELECT c.relname, t.attname, a.privilege_type AS privilege ' +
        'FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid ' +
        'JOIN pg_namespace n ON n.oid = c.relnamespace, LATERAL aclexplode(t.attacl) a ' +
        "WHERE n.nspname = 'public' AND a.grantee = 'rocket_runner'::regrole " +
        'ORDER BY 1, 2, 3',
    );
    const columnMap: Record<string, string[]> = {};
    for (const row of columns) {
      expect(row.privilege).toBe('UPDATE');
      (columnMap[row.relname] ??= []).push(row.attname);
    }
    expect(columnMap).toEqual(UPDATE_COLUMNS);
  });

  it('runs the Step 6 worker path as rocket_runner: request, spend, answer, task run, liveness', async () => {
    const created = await createCoreRequest(owner, {
      organizationId: org,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'step6.readonly v1; objective runner',
      workflowId: STEP6_READONLY_CAPABILITY,
      workflowVersion: '1',
      idempotencyKey: 'step6-runner-' + stamp,
    });
    await markCoreRequestStatus(owner, org, created.record.id, 'running');
    await createCoreExecution(owner, {
      requestId: created.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
      modelProvider: 'openai',
      modelId: 'gpt-6.2-sol',
    });
    const now = Date.now();
    await createPostgresQueue(owner as unknown as SqlClient).enqueue({
      id: ('q6' + stamp).slice(0, 64),
      organizationId: org,
      taskId: created.record.id,
      capabilityId: STEP6_READONLY_CAPABILITY,
      provider: 'openai',
      modelId: 'gpt-6.2-sol',
      turns: [{ action: null, signals: { ...blankSignals(), domText: 'vacancy rate' } }],
      nowMs: now,
    });
    const workerId = ('w6' + stamp).slice(0, 64);
    await runOnDatabase(runner, {
      organizationId: org,
      queue: createPostgresQueue(runner as unknown as SqlClient),
      workerId,
      slots: 1,
      root: mkdtempSync(path.join(tmpdir(), 'rocket-runner-step6-')),
      now: () => now + 1_000,
      once: true,
      guestFirewall: async () => 'present',
      livePlanner: {
        model: 'gpt-6.2-sol',
        answer: async () => ({
          kind: 'answer' as const,
          text: 'About 1.2 percent.',
          usage: {
            inputTokens: 30,
            cachedInputTokens: 0,
            outputTokens: 8,
            source: 'provider' as const,
          },
        }),
      },
    });
    const request = await owner.coreRequest.findFirst({ where: { id: created.record.id } });
    expect(request?.status).toBe('completed');
    const execution = await owner.coreExecution.findFirst({
      where: { requestId: created.record.id },
    });
    expect(execution?.status).toBe('completed');
    const note = await owner.coreAuditEvent.findFirst({
      where: { organizationId: org, requestId: created.record.id, action: 'step6_answer' },
    });
    expect(note?.note).toBe('About 1.2 percent.');
    const usage = await owner.coreUsageRecord.findMany({
      where: { executionId: execution?.id ?? '' },
    });
    expect(usage.find((row) => row.kind === 'ai_cost_commitment')?.commitmentState).toBe('settled');
    expect(usage.find((row) => row.kind === 'reservation')).toBeDefined();
    expect(usage.every((row) => row.organizationId === org)).toBe(true);
    const queued = await owner.executionTaskQueue.findFirst({
      where: { organizationId: org, taskId: created.record.id },
    });
    expect(queued?.status).toBe('finished');
    const liveness = await owner.executionHostLiveness.findUnique({ where: { workerId } });
    expect(liveness?.organizationId).toBe(org);
    const runs = await owner.executionTaskRun.findMany({ where: { workerId } });
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((row) => row.organizationId === org)).toBe(true);
  });

  it('records a provider error as rocket_runner: sanitized stop reason, uncertain commitment', async () => {
    const reason = 'model-error:400:unsupported_parameter:max_tokens';
    const created = await createCoreRequest(owner, {
      organizationId: org,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'step6.readonly v1; objective provider error',
      workflowId: STEP6_READONLY_CAPABILITY,
      workflowVersion: '1',
      idempotencyKey: 'step6-runner-error-' + stamp,
    });
    await markCoreRequestStatus(owner, org, created.record.id, 'running');
    await createCoreExecution(owner, {
      requestId: created.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
      modelProvider: 'openai',
      modelId: 'gpt-6.2-sol',
    });
    const now = Date.now();
    await createPostgresQueue(owner as unknown as SqlClient).enqueue({
      id: ('qe' + stamp).slice(0, 64),
      organizationId: org,
      taskId: created.record.id,
      capabilityId: STEP6_READONLY_CAPABILITY,
      provider: 'openai',
      modelId: 'gpt-6.2-sol',
      turns: [{ action: null, signals: { ...blankSignals(), domText: 'permitted websites' } }],
      nowMs: now,
    });
    const workerId = ('we' + stamp).slice(0, 64);
    await runOnDatabase(runner, {
      organizationId: org,
      queue: createPostgresQueue(runner as unknown as SqlClient),
      workerId,
      slots: 1,
      root: mkdtempSync(path.join(tmpdir(), 'rocket-runner-step6-error-')),
      now: () => now + 1_000,
      once: true,
      guestFirewall: async () => 'present',
      livePlanner: {
        model: 'gpt-6.2-sol',
        answer: async () => ({ kind: 'refused' as const, reason }),
      },
    });
    const request = await owner.coreRequest.findFirst({ where: { id: created.record.id } });
    expect(request?.status).toBe('failed');
    const execution = await owner.coreExecution.findFirst({
      where: { requestId: created.record.id },
    });
    expect(execution?.status).toBe('failed');
    expect(execution?.errorClass).toBe(reason);
    expect(execution?.outcomeKind).toBe(reason);
    const usage = await owner.coreUsageRecord.findMany({
      where: { executionId: execution?.id ?? '' },
    });
    // No provider usage: billing unknown, the reservation keeps counting and no actual row exists.
    expect(usage.find((row) => row.kind === 'ai_cost_commitment')?.commitmentState).toBe(
      'uncertain',
    );
    expect(usage.some((row) => row.measurementClass === 'actual')).toBe(false);
    const runs = await owner.executionTaskRun.findMany({ where: { workerId } });
    expect(runs.some((row) => row.stopReason === reason)).toBe(true);
    const queued = await owner.executionTaskQueue.findFirst({
      where: { organizationId: org, taskId: created.record.id },
    });
    expect(queued?.status).toBe('refused');
  });

  it('claims an owner approval, applies a cancel control, and cannot reuse the approval', async () => {
    const queue = createPostgresQueue(owner as unknown as SqlClient);
    const target = 'https://10.88.1.1:8443/form-' + stamp;
    const now = Date.now();
    await queue.enqueue({
      id: ('tk' + stamp).slice(0, 64),
      organizationId: org,
      taskId: 'job' + stamp,
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: target,
      turns: [
        {
          action: { type: 'click', target: '#go', arguments: '' },
          signals: turn('hold').signals,
          consequential: { key: 'ignored-hex' },
        },
        { action: null, signals: turn('wait').signals, approval: true },
        turn('later'),
        turn('tail'),
      ],
      nowMs: now,
    });
    const request = await createCoreRequest(owner, {
      organizationId: org,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'execution-host approval',
      workflowId: 'C1',
      workflowVersion: '1',
      idempotencyKey: 'apr-' + stamp,
    });
    const execution = await createCoreExecution(owner, {
      requestId: request.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(now),
    });
    const hex = 'ab'.repeat(32);
    const approval = await owner.coreApproval.create({
      data: {
        id: ('cap' + stamp).slice(0, 64),
        organizationId: org,
        requestId: request.record.id,
        executionId: execution.id,
        stepIndex: 1,
        actorId: 'owner',
        actionHash: hex,
        permissionsHash: hex,
        actionType: 'click',
        targetOrigin: 'https://10.88.1.1:8443',
        targetPath: '/form-' + stamp,
        formMethod: 'POST',
        payloadHash: hex,
        summary: 'approve the step',
        decision: 'approved',
        decidedAt: new Date(now),
        consumedAt: new Date(now),
        expiresAt: new Date(now + 60_000),
      },
    });
    const job = 'job' + stamp;
    const report = await runOnDatabase(runner, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue: createPostgresQueue(runner as unknown as SqlClient),
      workerId: ('wa' + stamp).slice(0, 64),
      slots: 1,
      root: mkdtempSync(path.join(tmpdir(), 'rocket-runner-ctl-')),
      now: () => now,
      drive: async (host) => {
        await host.tick();
        await host.tick();
        expect(host.report().tasks.find((row) => row.id === job)?.status).toBe('awaiting_approval');
        await queue.enqueueControl({
          id: ('ok' + stamp).slice(0, 64),
          organizationId: org,
          kind: 'approve',
          taskId: job,
          approvalId: approval.id,
          nowMs: now + 3,
        });
        await host.tick();
        expect(host.report().tasks.find((row) => row.id === job)?.status).toBe('running');
        await queue.enqueueControl({
          id: ('cn' + stamp).slice(0, 64),
          organizationId: org,
          kind: 'cancel',
          taskId: job,
          nowMs: now + 4,
        });
        await host.tick();
      },
    });
    expect(report.tasks.find((row) => row.id === job)?.status).toBe('cancelled');
    const claimed = await owner.coreApproval.findUnique({ where: { id: approval.id } });
    expect(claimed?.hostClaimedTaskId).toBe(job);
    const released = await runner.$executeRawUnsafe(
      'UPDATE core_approval SET host_claimed_task_id = NULL WHERE id = $1',
      approval.id,
    );
    expect(released).toBe(0);
    const stored = await owner.coreApproval.findUnique({ where: { id: approval.id } });
    expect(stored?.hostClaimedTaskId).toBe(job);
  });

  it('stop_everything as rocket_runner sets the latch, releases prepared-only, and keeps gated actions uncertain', async () => {
    const fields = {
      bodySha256: sha('body'),
      cookieSha256: sha('cookie'),
      contentType: 'application/json',
      method: 'POST' as const,
    };
    const prepared = randomBytes(8).toString('hex');
    const gated = randomBytes(8).toString('hex');
    await recordS2Event(owner, {
      organizationId: org,
      actionId: prepared,
      nonce: 'prep' + stamp + 'p',
      kind: 'action_prepared',
      actorRole: 'executor',
      digest: sha('p' + stamp),
      ...fields,
      approvalPayload: JSON.stringify({ operationKey: sha('pk' + stamp) }),
      decision: 'reqp' + stamp,
    });
    await recordS2Event(owner, {
      organizationId: org,
      actionId: gated,
      nonce: 'prep' + stamp + 'g',
      kind: 'action_prepared',
      actorRole: 'executor',
      digest: sha('g' + stamp),
      ...fields,
      approvalPayload: JSON.stringify({ operationKey: sha('gk' + stamp) }),
      decision: 'reqg' + stamp,
    });
    await recordS2Event(owner, {
      organizationId: org,
      actionId: gated,
      nonce: 'gate' + stamp,
      kind: 'gate_dispatch',
      actorRole: 'gate',
      digest: sha('gate' + stamp),
      ...fields,
      decision: 'forward',
    });
    const queue = createPostgresQueue(owner as unknown as SqlClient);
    const now = Date.now();
    await queue.enqueueControl({
      id: ('st' + stamp).slice(0, 64),
      organizationId: org,
      kind: 'stop_everything',
      nowMs: now,
    });
    let clock = now;
    const report = await runOnDatabase(runner, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue: createPostgresQueue(runner as unknown as SqlClient),
      workerId: ('ws' + stamp).slice(0, 64),
      slots: 1,
      root: mkdtempSync(path.join(tmpdir(), 'rocket-runner-stop-')),
      now: () => clock,
      drive: async (host) => {
        await host.tick();
        clock = now + LIVENESS_STALE_MS + 5_000;
        await host.tick();
      },
    });
    expect(report.graceful).toBe(true);
    expect(await readConsequentialOutcome(owner, org, gated)).toBe('outcome_uncertain');
    const releasedRows = await owner.coreActionEvent.count({
      where: {
        organizationId: org,
        actionId: prepared,
        kind: 'consequential_outcome',
        decision: 'released',
      },
    });
    expect(releasedRows).toBe(1);
    const latch = await owner.executionOrgStop.findUnique({ where: { organizationId: org } });
    expect(latch?.reason).toBe('stop_everything');
  });

  it('cannot delete or change the org stop latch, or clear graceful_stop_at', async () => {
    await owner.$executeRawUnsafe(
      "INSERT INTO execution_org_stop (organization_id, reason, set_at) VALUES ($1, 'kill', now()) ON CONFLICT DO NOTHING",
      org,
    );
    await expect(
      runner.$executeRawUnsafe('DELETE FROM execution_org_stop WHERE organization_id = $1', org),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "UPDATE execution_org_stop SET reason = 'kill' WHERE organization_id = $1",
        org,
      ),
    ).rejects.toThrow(DENIED);
    await expect(runner.$executeRawUnsafe('TRUNCATE execution_org_stop')).rejects.toThrow(DENIED);
    const worker = ('wg' + stamp).slice(0, 64);
    await runner.$executeRawUnsafe(
      'INSERT INTO execution_host_liveness (worker_id, recorded_at, graceful_stop_at, slot_count, busy_slots, waiting_tasks) VALUES ($1, now(), now(), 1, 0, 0)',
      worker,
    );
    await expect(
      runner.$executeRawUnsafe(
        'UPDATE execution_host_liveness SET graceful_stop_at = NULL WHERE worker_id = $1',
        worker,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        'INSERT INTO execution_host_liveness (worker_id, recorded_at, graceful_stop_at, slot_count, busy_slots, waiting_tasks) VALUES ($1, now(), NULL, 1, 0, 0) ' +
          'ON CONFLICT (worker_id) DO UPDATE SET graceful_stop_at = EXCLUDED.graceful_stop_at',
        worker,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe('DELETE FROM execution_host_liveness WHERE worker_id = $1', worker),
    ).rejects.toThrow(DENIED);
    const kept = await owner.executionHostLiveness.findUnique({ where: { workerId: worker } });
    expect(kept?.gracefulStopAt).not.toBeNull();
    const latch = await owner.executionOrgStop.findUnique({ where: { organizationId: org } });
    expect(latch).not.toBeNull();
  });

  it('reads and writes nothing in another organization', async () => {
    const queue = createPostgresQueue(owner as unknown as SqlClient);
    await queue.enqueue({
      id: ('xq' + stamp).slice(0, 64),
      organizationId: other,
      taskId: 'x' + stamp,
      capabilityId: 'C1',
      turns: [turn('x')],
      nowMs: Date.now(),
    });
    const request = await createCoreRequest(owner, {
      organizationId: other,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'other org',
      workflowId: 'C1',
      workflowVersion: '1',
      idempotencyKey: 'x-' + stamp,
    });
    await owner.$executeRawUnsafe(
      "INSERT INTO execution_org_stop (organization_id, reason, set_at) VALUES ($1, 'kill', now())",
      other,
    );
    await owner.$executeRawUnsafe(
      'INSERT INTO execution_host_liveness (worker_id, recorded_at, slot_count, busy_slots, waiting_tasks, organization_id) VALUES ($1, now(), 1, 0, 0, $2)',
      ('xl' + stamp).slice(0, 64),
      other,
    );
    for (const table of [
      'core_request',
      'core_execution',
      'core_usage_record',
      'core_audit_event',
      'core_approval',
      'core_action_event',
      'execution_task_queue',
      'execution_org_stop',
      'execution_host_liveness',
      'execution_task_run',
    ]) {
      const rows = await runner.$queryRawUnsafe<Array<{ n: number }>>(
        'SELECT count(*)::int AS n FROM ' + table + ' WHERE organization_id IS DISTINCT FROM $1',
        org,
      );
      expect(rows[0]?.n, table).toBe(0);
    }
    const bindings = await runner.$queryRawUnsafe<Array<{ organization_id: string }>>(
      'SELECT organization_id FROM execution_runner_org',
    );
    expect(bindings).toEqual([{ organization_id: org }]);
    expect(
      await runner.$executeRawUnsafe(
        "UPDATE execution_task_queue SET status = 'leased' WHERE organization_id = $1",
        other,
      ),
    ).toBe(0);
    expect(
      await runner.$executeRawUnsafe(
        "UPDATE core_request SET status = 'failed' WHERE id = $1",
        request.record.id,
      ),
    ).toBe(0);
    expect(
      await runner.$executeRawUnsafe(
        'UPDATE execution_host_liveness SET slot_count = 9 WHERE organization_id = $1',
        other,
      ),
    ).toBe(0);
    await expect(
      runner.$executeRawUnsafe(
        "INSERT INTO execution_org_stop (organization_id, reason, set_at) VALUES ($1, 'kill', now())",
        ('xn' + stamp).slice(0, 64),
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      createCoreRequest(runner, {
        organizationId: other,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'forged',
        workflowId: 'C1',
        workflowVersion: '1',
        idempotencyKey: 'xf-' + stamp,
      }),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        'INSERT INTO execution_host_liveness (worker_id, recorded_at, slot_count, busy_slots, waiting_tasks, organization_id) VALUES ($1, now(), 1, 0, 0, $2)',
        ('xw' + stamp).slice(0, 64),
        other,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "INSERT INTO core_audit_event (id, organization_id, actor_kind, action, outcome, note) VALUES ($1, $2, 'system', 'x', 'x', 'x')",
        ('xa' + stamp).slice(0, 64),
        other,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe('UPDATE execution_runner_org SET organization_id = $1', other),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "INSERT INTO execution_runner_org (role_name, organization_id) VALUES ('rocket_runner_x', $1)",
        other,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe("SELECT set_config('role', 'prisma', false)"),
    ).rejects.toThrow(/permission denied|does not exist/i);
  });

  it('cannot requeue a task, delete or rewrite audit rows, or touch unrelated tables', async () => {
    const queue = createPostgresQueue(owner as unknown as SqlClient);
    const id = ('rq' + stamp).slice(0, 64);
    await queue.enqueue({
      id,
      organizationId: org,
      taskId: 'rq' + stamp,
      capabilityId: 'C1',
      turns: [turn('rq')],
      nowMs: Date.now(),
    });
    await owner.$executeRawUnsafe(
      "UPDATE execution_task_queue SET status = 'cancelled' WHERE id = $1",
      id,
    );
    expect(
      await runner.$executeRawUnsafe(
        "UPDATE execution_task_queue SET status = 'queued' WHERE id = $1",
        id,
      ),
    ).toBe(0);
    await owner.$executeRawUnsafe(
      "UPDATE execution_task_queue SET status = 'leased' WHERE id = $1",
      id,
    );
    await expect(
      runner.$executeRawUnsafe(
        "UPDATE execution_task_queue SET status = 'queued' WHERE id = $1",
        id,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "UPDATE execution_task_queue SET turns = '[]'::jsonb WHERE id = $1",
        id,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe('DELETE FROM execution_task_queue WHERE id = $1', id),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "INSERT INTO execution_task_queue (id, organization_id, task_id, capability_id, turns, status, updated_at) VALUES ($1, $2, 'y', 'C1', '[]'::jsonb, 'queued', now())",
        ('ri' + stamp).slice(0, 64),
        org,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "UPDATE core_audit_event SET note = 'x' WHERE organization_id = $1",
        org,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe('DELETE FROM core_audit_event WHERE organization_id = $1', org),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe('DELETE FROM core_request WHERE organization_id = $1', org),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe('DELETE FROM core_usage_record WHERE organization_id = $1', org),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "UPDATE core_usage_record SET organization_id = 'x' WHERE organization_id = $1",
        org,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      runner.$executeRawUnsafe(
        "UPDATE core_action_event SET decision = 'x' WHERE organization_id = $1",
        org,
      ),
    ).rejects.toThrow(DENIED);
    for (const table of [
      'recipients',
      'tasks',
      'audit_events',
      'gmail_oauth_credentials',
      'communication_events',
      'owner_notification_intents',
    ]) {
      await expect(
        runner.$queryRawUnsafe('SELECT 1 FROM ' + table + ' LIMIT 1'),
        table,
      ).rejects.toThrow(/permission denied/i);
    }
  });
});

/**
 * PR-1 (Director pt246u): an operational SIGTERM is not a stop, and no ordinary restart
 * bypasses one. Every worker run here is rocket_runner with the production grants. The
 * owner only seeds requests and stops (as the web app and the owner would) and reads results.
 */
describe.skipIf(!RAW_URL)('operational shutdown and stops as rocket_runner', () => {
  const stamp = randomBytes(5).toString('hex');
  let owner: DbClient;
  let runner: DbClient;
  let seq = 0;

  beforeAll(async () => {
    const ownerUrl = loopback(RAW_URL ?? '');
    owner = createPrismaClient(ownerUrl.toString());
    // Test-only credential for this throwaway database. Never printed.
    const password = randomBytes(24).toString('hex');
    await owner.$executeRawUnsafe(
      "ALTER ROLE rocket_runner WITH LOGIN PASSWORD '" + password + "'",
    );
    const runnerUrl = new URL(ownerUrl.toString());
    runnerUrl.username = 'rocket_runner';
    runnerUrl.password = password;
    runner = createPrismaClient(runnerUrl.toString());
  }, 60_000);

  afterAll(async () => {
    await runner?.$disconnect();
    if (owner) {
      await owner.$executeRawUnsafe('ALTER ROLE rocket_runner WITH NOLOGIN PASSWORD NULL');
      await owner.$executeRawUnsafe(
        "DELETE FROM execution_runner_org WHERE role_name = 'rocket_runner'",
      );
      await owner.$disconnect();
    }
  });

  /** A fresh organization per case, because the runner can never lift a latch. */
  async function freshOrg(): Promise<string> {
    seq += 1;
    const org = ('rs' + stamp + seq).slice(0, 64);
    await owner.$executeRawUnsafe(
      'INSERT INTO execution_runner_org (role_name, organization_id) VALUES ($1, $2) ' +
        'ON CONFLICT (role_name) DO UPDATE SET organization_id = EXCLUDED.organization_id',
      'rocket_runner',
      org,
    );
    return org;
  }

  /** What the web route does for one question: request, execution, queue row. */
  async function ask(org: string, name: string): Promise<string> {
    const created = await createCoreRequest(owner, {
      organizationId: org,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'step6.readonly v1; objective ' + name,
      workflowId: STEP6_READONLY_CAPABILITY,
      workflowVersion: '1',
      idempotencyKey: 'op-' + name + '-' + org,
    });
    await markCoreRequestStatus(owner, org, created.record.id, 'running');
    await createCoreExecution(owner, {
      requestId: created.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
      modelProvider: 'openai',
      modelId: 'gpt-6.2-sol',
    });
    await createPostgresQueue(owner as unknown as SqlClient).enqueue({
      id: ('q' + name + org).slice(0, 64),
      organizationId: org,
      taskId: created.record.id,
      capabilityId: STEP6_READONLY_CAPABILITY,
      provider: 'openai',
      modelId: 'gpt-6.2-sol',
      turns: [{ action: null, signals: { ...blankSignals(), domText: name } }],
      nowMs: Date.now(),
    });
    return created.record.id;
  }

  function planner(onAnswer?: () => Promise<void>, stopped = false) {
    return {
      model: 'gpt-6.2-sol',
      answer: async (): Promise<Step6Outcome> => {
        await onAnswer?.();
        if (stopped) return { kind: 'stopped', sent: false };
        return {
          kind: 'answer' as const,
          text: 'Fixture answer.',
          usage: {
            inputTokens: 10,
            cachedInputTokens: 0,
            outputTokens: 3,
            source: 'provider' as const,
          },
        };
      },
    };
  }

  /** One worker run as rocket_runner: serve until the signal aborts, or one tick without one. */
  async function work(
    org: string,
    workerId: string,
    extra: {
      signal?: AbortSignal;
      queue?: (base: TaskQueue) => TaskQueue;
      onAnswer?: () => Promise<void>;
      firewall?: 'present' | 'missing';
      fileLatch?: { isSet(): Promise<boolean> };
      stopped?: boolean;
    } = {},
  ) {
    const base = createPostgresQueue(runner as unknown as SqlClient);
    return runOnDatabase(runner, {
      organizationId: org,
      queue: extra.queue ? extra.queue(base) : base,
      workerId,
      slots: 1,
      root: mkdtempSync(path.join(tmpdir(), 'rocket-opstop-')),
      now: () => Date.now(),
      once: extra.signal === undefined,
      signal: extra.signal,
      pollMs: 10,
      guestFirewall: async () => extra.firewall ?? 'present',
      fileLatch: extra.fileLatch,
      livePlanner: planner(extra.onAnswer, extra.stopped),
    });
  }

  async function latchState(org: string, workerId: string) {
    const stop = await owner.executionOrgStop.findUnique({ where: { organizationId: org } });
    const live = await owner.executionHostLiveness.findUnique({ where: { workerId } });
    return { stop: stop?.reason ?? null, graceful: live?.gracefulStopAt ?? null };
  }

  async function status(id: string) {
    return (await owner.coreRequest.findFirst({ where: { id } }))?.status;
  }

  it('stop then start claims work with no DB edits: no org stop row, no graceful_stop_at, exit 0', async () => {
    const org = await freshOrg();
    const workerId = ('wo' + stamp).slice(0, 64);
    const first = await ask(org, 'first');
    const sigterm = new AbortController();
    let second = '';
    const report = await work(org, workerId, {
      signal: sigterm.signal,
      onAnswer: async () => {
        // A new question arrives, then systemctl stop sends SIGTERM.
        second = await ask(org, 'second');
        sigterm.abort();
      },
    });
    expect(report.halted).toBe(false);
    expect(exitStatusForReport(report)).toBe(0);
    expect(await latchState(org, workerId)).toEqual({ stop: null, graceful: null });
    expect(await status(first)).toBe('completed');
    expect(await status(second)).toBe('running');
    // systemctl start: no owner statement in between.
    const restarted = await work(org, workerId);
    expect(restarted.halted).toBe(false);
    expect(await status(second)).toBe('completed');
    expect(await latchState(org, workerId)).toEqual({ stop: null, graceful: null });
  });

  it('a question in flight at SIGTERM ends cancelled with reason shutdown, not an org stop', async () => {
    const org = await freshOrg();
    const workerId = ('wq' + stamp).slice(0, 64);
    const asked = await ask(org, 'inflight');
    const sigterm = new AbortController();
    const report = await work(org, workerId, {
      signal: sigterm.signal,
      stopped: true,
      // The host signal aborts the model call (cli.ts passes it to the planner).
      onAnswer: async () => sigterm.abort(),
    });
    expect(report.halted).toBe(false);
    expect(report.reasons[asked]).toBe('shutdown');
    expect(await latchState(org, workerId)).toEqual({ stop: null, graceful: null });
    expect(await status(asked)).toBe('cancelled');
  });

  it('an emergency stop present at SIGTERM still latches and blocks after restart; the row is unchanged', async () => {
    const org = await freshOrg();
    const workerId = ('we' + stamp).slice(0, 64);
    await owner.$executeRawUnsafe(
      "INSERT INTO execution_org_stop (organization_id, reason, set_at) VALUES ($1, 'kill', now())",
      org,
    );
    const sigterm = new AbortController();
    sigterm.abort();
    const report = await work(org, workerId, { signal: sigterm.signal });
    expect(report.halted).toBe(true);
    expect(exitStatusForReport(report)).toBe(77);
    const pending = await ask(org, 'blocked-e');
    const restarted = await work(org, workerId);
    expect(restarted.halted).toBe(true);
    expect(await status(pending)).toBe('running');
    expect((await latchState(org, workerId)).stop).toBe('kill');
  });

  it('stop_everything and kill controls still block after an ordinary restart', async () => {
    for (const kind of ['stop_everything', 'kill'] as const) {
      const org = await freshOrg();
      const workerId = ('wc' + kind + stamp).slice(0, 64);
      await createPostgresQueue(owner as unknown as SqlClient).enqueueControl({
        id: ('c' + kind + org).slice(0, 64),
        organizationId: org,
        kind,
        nowMs: Date.now(),
      });
      await work(org, workerId);
      const sigterm = new AbortController();
      sigterm.abort();
      expect((await work(org, workerId, { signal: sigterm.signal })).halted).toBe(true);
      const pending = await ask(org, 'blocked-' + kind);
      expect((await work(org, workerId)).halted).toBe(true);
      expect(await status(pending)).toBe('running');
      expect((await latchState(org, workerId)).stop).toBe(kind);
    }
  });

  it('an error-path shutdown (guest firewall missing) still latches and blocks after restart', async () => {
    const org = await freshOrg();
    const workerId = ('wf' + stamp).slice(0, 64);
    await expect(
      work(org, workerId, { signal: new AbortController().signal, firewall: 'missing' }),
    ).rejects.toThrow('guest_firewall_missing');
    const state = await latchState(org, workerId);
    expect(state.stop).toBe('shutdown');
    expect(state.graceful).not.toBeNull();
    const pending = await ask(org, 'blocked-f');
    expect((await work(org, workerId)).halted).toBe(true);
    expect(await status(pending)).toBe('running');
  });

  it('a stored graceful_stop_at at SIGTERM still latches and blocks after restart', async () => {
    const org = await freshOrg();
    const workerId = ('wg' + stamp).slice(0, 64);
    await owner.$executeRawUnsafe(
      'INSERT INTO execution_host_liveness (worker_id, recorded_at, graceful_stop_at, slot_count, busy_slots, waiting_tasks, organization_id) VALUES ($1, now(), now(), 1, 0, 0, $2)',
      workerId,
      org,
    );
    const sigterm = new AbortController();
    sigterm.abort();
    const report = await work(org, workerId, { signal: sigterm.signal });
    expect(report.halted).toBe(true);
    expect(exitStatusForReport(report)).toBe(77);
    const state = await latchState(org, workerId);
    expect(state.stop).toBe('shutdown');
    expect(state.graceful).not.toBeNull();
    const pending = await ask(org, 'blocked-g');
    expect((await work(org, workerId)).halted).toBe(true);
    expect(await status(pending)).toBe('running');
  });

  it('an unexpected error during the operational drain takes the stop path and blocks after restart', async () => {
    const org = await freshOrg();
    const workerId = ('wx' + stamp).slice(0, 64);
    const sigterm = new AbortController();
    sigterm.abort();
    // With the signal already aborted, every heartbeat is inside the shutdown drain.
    const report = await work(org, workerId, {
      signal: sigterm.signal,
      queue: (base) => ({
        ...base,
        heartbeat: async () => {
          throw new Error('db_blip');
        },
      }),
    });
    expect(report.halted).toBe(true);
    expect(exitStatusForReport(report)).toBe(77);
    const state = await latchState(org, workerId);
    expect(state.stop).toBe('shutdown');
    const pending = await ask(org, 'blocked-x');
    expect((await work(org, workerId)).halted).toBe(true);
    expect(await status(pending)).toBe('running');
  });

  it('a stop_everything control still queued at SIGTERM is applied by the restart before it claims', async () => {
    const org = await freshOrg();
    const workerId = ('wu' + stamp).slice(0, 64);
    const pending = await ask(org, 'queued-control');
    await createPostgresQueue(owner as unknown as SqlClient).enqueueControl({
      id: ('cu' + org).slice(0, 64),
      organizationId: org,
      kind: 'stop_everything',
      nowMs: Date.now(),
    });
    const sigterm = new AbortController();
    sigterm.abort();
    // The unclaimed control is not seen at SIGTERM (review F3): nothing runs until the next start.
    await work(org, workerId, { signal: sigterm.signal });
    const restarted = await work(org, workerId);
    expect(restarted.halted).toBe(true);
    expect((await latchState(org, workerId)).stop).toBe('stop_everything');
    expect(await status(pending)).toBe('running');
  });

  it('a stop activated during shutdown (org stop row, or the host stop file) still blocks after restart', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rocket-file-latch-'));
    for (const via of ['row', 'file'] as const) {
      const org = await freshOrg();
      const workerId = ('wd' + via + stamp).slice(0, 64);
      const file = path.join(dir, 'org-stop-' + via);
      const sigterm = new AbortController();
      sigterm.abort();
      let fired = false;
      const report = await work(org, workerId, {
        signal: sigterm.signal,
        fileLatch: fileStopLatch(file),
        // With the signal already aborted, the first heartbeat is inside shutdown, before exit.
        queue: (base) => ({
          ...base,
          heartbeat: async (beat) => {
            if (!fired) {
              fired = true;
              if (via === 'row') {
                await owner.$executeRawUnsafe(
                  "INSERT INTO execution_org_stop (organization_id, reason, set_at) VALUES ($1, 'stop_everything', now())",
                  org,
                );
              } else writeFileSync(file, 'stop');
            }
            await base.heartbeat(beat);
          },
        }),
      });
      expect(fired).toBe(true);
      expect(report.halted).toBe(true);
      expect(exitStatusForReport(report)).toBe(77);
      const state = await latchState(org, workerId);
      // An existing row keeps its own reason; shutdown never replaces or deletes it.
      expect(state.stop).toBe(via === 'row' ? 'stop_everything' : 'shutdown');
      expect(state.graceful).not.toBeNull();
      const pending = await ask(org, 'blocked-d' + via);
      expect((await work(org, workerId, { fileLatch: fileStopLatch(file) })).halted).toBe(true);
      expect(await status(pending)).toBe('running');
    }
  });
});
