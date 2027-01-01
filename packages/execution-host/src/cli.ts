#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createPrismaClient } from '@aicaa/db';
import { fetchConversationPage, readConversationAuthorizedSourceHosts } from '@aicaa/s2-action';

import { parseArgs, type HostArgs } from './args.js';
import { takeDatabaseUrl } from './env.js';
import {
  createLivePlanner,
  fileStopLatch,
  plannerEnvironment,
  readLivePlannerConfig,
} from './live-planner.js';
import { readStep6SpendConfig } from './step6-spend.js';
import { readConversationConfig } from './conversation.js';
import { readGmailBridge } from './gmail-bridge.js';
import { readScreenshotBridge } from './screenshot-bridge.js';
import { createPostgresQueue, type SqlClient } from './pg-queue.js';
import {
  guestFirewallSuspended,
  isolatedDevHost,
  verifyInstalledGuestFirewall,
} from './guest-firewall.js';
import { classifyDatabaseError } from './db-transient.js';
import { runOnDatabase } from './session.js';
import { defaultTransientFailureFile, fileTransientFailureLog } from './transient-failures.js';
import { readPollMs, type HostReport } from './worker.js';

/** A stop exit. systemd RestartPreventExitStatus must include this. */
export const ORG_STOP_EXIT_STATUS = 77;

export function exitStatusForReport(report: HostReport): number {
  return report.halted ? ORG_STOP_EXIT_STATUS : 0;
}

/**
 * Guest firewall loss or failure to verify it. The worker writes execution_org_stop
 * before it throws these, so the exit is a stop exit and the host latch is recorded.
 * Any other error exits 1 and may restart.
 */
const FIREWALL_STOP_ERRORS = new Set(['guest_firewall_missing', 'guest_firewall_unverified']);

export function exitStatusForError(message: string): number {
  return FIREWALL_STOP_ERRORS.has(message) ? ORG_STOP_EXIT_STATUS : 1;
}

const KNOWN_ERRORS = new Set([
  'credentials_on_argv',
  'database_url_env_name',
  'database_url_missing',
  'live_mode_required',
  'database_connection_failed',
  'slot_count',
  'usage_cost',
  'usage_missing',
  'reconcile_dispatched',
  'worker_id_required',
  'organization_id_required',
  'guest_firewall_missing',
  'guest_firewall_unverified',
]);

export async function runHost(
  args: HostArgs,
  env: NodeJS.ProcessEnv = process.env,
): Promise<HostReport> {
  const root = args.root || mkdtempSync(path.join(tmpdir(), 'rocket-execution-'));
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const stop = new AbortController();
  const workerEnv = plannerEnvironment(env, (file) => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  });
  const plannerConfig = readLivePlannerConfig(workerEnv);
  const step6Spend = readStep6SpendConfig(workerEnv);
  const conversation = readConversationConfig(workerEnv);
  const authorizedSourceHosts = readConversationAuthorizedSourceHosts(workerEnv);
  const livePlanner =
    plannerConfig.enabled && plannerConfig.apiKey
      ? createLivePlanner({
          apiKey: plannerConfig.apiKey,
          baseUrl: plannerConfig.baseUrl,
          model: plannerConfig.model,
          signal: stop.signal,
          modelFetch: async (url, init) => {
            const response = await fetch(url, init);
            return { status: response.status, headers: response.headers, body: response.body };
          },
          pageFetch: (url, init) => fetchConversationPage(url, init, authorizedSourceHosts),
          authorizedSourceHosts,
          latch: fileStopLatch(),
          webSearch: conversation.webSearch !== false,
          browserEnv: workerEnv,
          gmailBridge: readGmailBridge(workerEnv),
          screenshotBridge: readScreenshotBridge(workerEnv),
          emailDraft: workerEnv.CORE_EMAIL_DRAFT_CARD === 'true',
        })
      : undefined;
  delete env.OPENAI_API_KEY;
  const url = takeDatabaseUrl(env, args.databaseUrlEnv);
  const onStop = () => stop.abort();
  process.on('SIGTERM', onStop);
  process.on('SIGINT', onStop);
  let prisma: ReturnType<typeof createPrismaClient>;
  try {
    prisma = createPrismaClient(url);
    await prisma.$connect();
  } catch {
    throw new Error('database_connection_failed');
  }
  try {
    return await runOnDatabase(prisma, {
      organizationId: args.organizationId,
      queue: createPostgresQueue(prisma as unknown as SqlClient),
      workerId: args.workerId,
      slots: args.slots,
      root,
      now: () => Date.now(),
      once: args.once,
      signal: stop.signal,
      guestFirewall: isolatedDevHost(workerEnv)
        ? async () => 'present'
        : verifyInstalledGuestFirewall,
      claimsSuspended: isolatedDevHost(workerEnv) ? () => false : () => guestFirewallSuspended(),
      fileLatch: fileStopLatch(),
      livePlanner,
      step6Spend,
      conversation,
      pollMs: readPollMs(workerEnv),
      transientFailures: fileTransientFailureLog(defaultTransientFailureFile(env)),
    });
  } finally {
    await prisma.$disconnect();
  }
}

/** Completed tasks keep their own outcome. A stale launch_failed label is not the summary. */
export function publicStopReason(
  task: { readonly status: string; readonly stopReason: string | null },
  recorded: string | undefined,
): string | null {
  if (task.status === 'completed' && recorded === 'launch_failed') return task.stopReason;
  return recorded ?? task.stopReason;
}

function publicReport(report: HostReport) {
  return {
    mode: report.durable ? 'durable' : 'memory',
    slots: report.slots,
    halted: report.halted,
    graceful: report.graceful,
    tasks: report.tasks.map((task) => ({
      id: task.id,
      status: task.status,
      stopReason: publicStopReason(task, report.reasons[task.id]),
      slotIndex: task.slotIndex,
      actions: task.actions,
    })),
    launches: report.launches.map((launch) => ({
      taskId: launch.taskId,
      slotIndex: launch.slotIndex,
      uidStart: launch.uidStart,
      uidCount: launch.uidCount,
    })),
    usage: report.usage.map((row) => ({
      taskId: row.taskId,
      callSequence: row.callSequence,
      state: row.state,
      costNano: row.costNano,
    })),
    dispatches: report.dispatches.length,
    redirects: report.redirects.length,
    step6: report.step6.map((row) => ({
      taskId: row.taskId,
      kind: row.outcome.kind,
      host: row.outcome.kind === 'browse' ? row.outcome.host : null,
    })),
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  try {
    const report = await runHost(parseArgs(argv));
    process.stdout.write(`${JSON.stringify(publicReport(report))}\n`);
    if (exitStatusForReport(report) !== 0) process.exitCode = ORG_STOP_EXIT_STATUS;
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    process.stderr.write(`${KNOWN_ERRORS.has(message) ? message : 'execution_host_failed'}\n`);
    // Error class only (fixed tokens), so the journal shows why the worker exited.
    const cls = classifyDatabaseError(error);
    const name =
      error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'unknown';
    process.stderr.write(
      'execution_host_error_class class=' +
        (cls.transient ? 'transient_db' : 'other') +
        ' code=' +
        cls.label +
        ' name=' +
        name +
        '\n',
    );
    process.exitCode = exitStatusForError(message);
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) void main();
