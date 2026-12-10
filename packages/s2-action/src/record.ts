import {
  buildCoreReport,
  buildUsageRows,
  canTransition,
  injectionSuspected,
  judgeVerification,
  type CoreStatus,
  type ExecutorObservation,
  type VerifierObservation,
} from '@aicaa/rocket-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WORKFLOW_ID } from './ids.js';
import { redactDiagnostic } from './classify-request.js';

export interface HistoryItem {
  id: string;
  status: string;
  workflowId: string;
  createdAt: string;
}

export function screenUntrusted(text: string): 'ok' | 'injection_suspected' {
  return injectionSuspected(text) ? 'injection_suspected' : 'ok';
}

export function assertTransition(from: CoreStatus, to: CoreStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`illegal core transition ${from} -> ${to}`);
  }
}

export function appendHistory(runDir: string, item: HistoryItem): void {
  appendFileSync(path.join(runDir, 'history.jsonl'), `${JSON.stringify(item)}\n`, { mode: 0o644 });
}

export function judgeRun(input: {
  readonly sent: boolean;
  readonly claimBodySha: string | null;
  readonly effectBodySha: string | null;
  readonly reason: string;
  readonly steps: number;
  readonly durationMs: number;
}) {
  const observation: ExecutorObservation = input.sent
    ? {
        stopped: false,
        outcomeKind: 'sent',
        claimDigest: input.claimBodySha,
        errorClass: null,
        steps: input.steps,
        attempt: 1,
        isRetry: false,
        durationMs: input.durationMs,
        stopReason: null,
      }
    : {
        stopped: true,
        outcomeKind: 'refused',
        claimDigest: null,
        errorClass: input.reason,
        steps: input.steps,
        attempt: 1,
        isRetry: false,
        durationMs: input.durationMs,
        stopReason: input.reason,
      };
  const verifier: VerifierObservation | null = input.sent
    ? {
        readBackDigest: input.effectBodySha,
        verificationReference: input.effectBodySha,
        steps: 0,
        durationMs: 0,
        outcomeKind: null,
        errorClass: null,
        stopReason: null,
      }
    : null;
  return judgeVerification(observation, verifier);
}

export function writeTelemetry(input: {
  readonly runDir: string;
  readonly requestId: string;
  readonly status: CoreStatus;
  readonly outcomeKind: string | null;
  readonly errorClass: string | null;
  readonly durationMs: number;
  readonly steps: number;
  readonly createdAt: string;
}): void {
  const usage = buildUsageRows({
    requestId: input.requestId,
    capabilityId: WORKFLOW_ID,
    capabilityVersion: '1',
    organizationId: 'local',
    actorId: 'owner',
    durationMs: input.durationMs,
    steps: input.steps,
  });
  writeFileSync(path.join(input.runDir, 'usage.json'), `${JSON.stringify(usage, null, 2)}\n`, {
    mode: 0o644,
  });
  const report = buildCoreReport({
    from: input.createdAt,
    to: input.createdAt,
    requests: 1,
    executions: [
      {
        status: input.status,
        outcomeKind: input.outcomeKind,
        errorClass: input.errorClass === null ? null : redactDiagnostic(input.errorClass),
        durationMs: input.durationMs,
      },
    ],
    usage: usage.map((row) => ({
      kind: row.kind,
      quantity: row.quantity,
      costAmount: row.costAmount,
      measurementClass: row.measurementClass,
    })),
  });
  writeFileSync(path.join(input.runDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o644,
  });
}

export function ensureDir(dir: string, mode: number): void {
  mkdirSync(dir, { recursive: true, mode });
  // mkdir mode is masked by umask; set it explicitly.
  // chmod is done by the caller when the mode includes setgid or sticky bits.
}
