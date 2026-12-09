import type { ExecutionBudget } from './execution.js';
import { canonicalize } from './instructions.js';

export const DEFAULT_APPROVAL_TTL_MS = 10 * 60 * 1000;

export interface MaterialEffect {
  readonly actionType: string;
  readonly origin: string;
  readonly path: string;
  readonly selector: string;
  readonly elementIdentity: string;
  readonly accessibleName: string;
  readonly formAction: string | null;
  readonly formMethod: string | null;
  readonly payloadHash: string;
  /** Trusted policy label. Not part of the action hash and not page text. */
  readonly label?: string;
}

export interface EntitlementSnapshot {
  readonly enabled: boolean;
  readonly tools: readonly string[];
  readonly budget: Pick<
    ExecutionBudget,
    'maxSteps' | 'maxAiTokens' | 'maxDurationMs' | 'maxReadOnlyRetries' | 'maxEstimatedCostUsd'
  >;
}

export function permissionsHash(
  input: {
    readonly capabilityId: string;
    readonly capabilityVersion: string;
    readonly permittedOrigins: readonly string[];
    readonly actorId: string;
    readonly organizationId: string;
    readonly enabled: boolean;
    readonly tools: readonly string[];
    readonly budget: EntitlementSnapshot['budget'];
  },
  digest: (value: string) => string,
): string {
  return digest(
    canonicalize({
      actorId: input.actorId,
      budget: {
        maxAiTokens: input.budget.maxAiTokens,
        maxDurationMs: input.budget.maxDurationMs,
        maxEstimatedCostUsd: input.budget.maxEstimatedCostUsd,
        maxReadOnlyRetries: input.budget.maxReadOnlyRetries,
        maxSteps: input.budget.maxSteps,
      },
      capabilityId: input.capabilityId,
      capabilityVersion: input.capabilityVersion,
      enabled: input.enabled,
      organizationId: input.organizationId,
      permittedOrigins: [...input.permittedOrigins].sort(),
      tools: [...input.tools].sort(),
    }),
  );
}

export function materialPayloadHash(
  values: readonly { readonly name: string; readonly value: string }[],
  digest: (value: string) => string,
): string {
  const rows = [...values]
    .map((item) => ({ name: item.name, value: item.value }))
    .sort((left, right) => {
      if (left.name < right.name) return -1;
      if (left.name > right.name) return 1;
      if (left.value < right.value) return -1;
      if (left.value > right.value) return 1;
      return 0;
    });
  return digest(canonicalize(rows));
}

export function actionHash(
  input: {
    readonly organizationId: string;
    readonly actorId: string;
    readonly requestId: string;
    readonly executionId: string;
    readonly stepIndex: number;
    readonly capabilityId: string;
    readonly capabilityVersion: string;
    readonly effect: MaterialEffect;
    readonly permissionsHash: string;
  },
  digest: (value: string) => string,
): string {
  return digest(
    canonicalize({
      accessibleName: input.effect.accessibleName,
      actionType: input.effect.actionType,
      actorId: input.actorId,
      capabilityId: input.capabilityId,
      capabilityVersion: input.capabilityVersion,
      elementIdentity: input.effect.elementIdentity,
      executionId: input.executionId,
      formAction: input.effect.formAction,
      formMethod: input.effect.formMethod,
      organizationId: input.organizationId,
      origin: input.effect.origin,
      path: input.effect.path,
      payloadHash: input.effect.payloadHash,
      permissionsHash: input.permissionsHash,
      requestId: input.requestId,
      selector: input.effect.selector,
      stepIndex: input.stepIndex,
    }),
  );
}

export function sameMaterialEffect(left: MaterialEffect, right: MaterialEffect): boolean {
  return (
    left.actionType === right.actionType &&
    left.origin === right.origin &&
    left.path === right.path &&
    left.selector === right.selector &&
    left.elementIdentity === right.elementIdentity &&
    left.accessibleName === right.accessibleName &&
    left.formAction === right.formAction &&
    left.formMethod === right.formMethod &&
    left.payloadHash === right.payloadHash
  );
}

export type Reconstruction = 'proceed' | 'invalidate' | 'uncertain';

/**
 * Read-only replay is not assumed to rebuild every browser.
 * Missing live state is uncertainty. A different material effect invalidates.
 * Nothing is invented.
 */
export function reconstructionDecision(input: {
  readonly replayComplete: boolean;
  readonly live: MaterialEffect | null;
  readonly approved: MaterialEffect;
}): Reconstruction {
  if (!input.replayComplete || input.live === null) return 'uncertain';
  if (!input.approved.payloadHash || !input.live.payloadHash) return 'uncertain';
  if (!sameMaterialEffect(input.approved, input.live)) return 'invalidate';
  return 'proceed';
}

export interface DerivedStep {
  readonly stepIndex: number;
  readonly actionType: string;
  readonly path: string;
  readonly selector: string;
  readonly payloadHash: string;
}

/** Metadata only. No page text, prompt, or model response. */
export function stepAuditNote(step: DerivedStep): string {
  return `step=${step.stepIndex} action=${step.actionType} selector=${step.selector || '-'} payload=${step.payloadHash}`;
}

export function parseStepAuditNote(note: string): DerivedStep | null {
  const match = /^step=(\d+) action=([a-z_]+) selector=(\S*) payload=([0-9a-f]*)$/.exec(
    note.trim(),
  );
  if (!match || !match[1] || !match[2] || match[3] === undefined || !match[4]) {
    return null;
  }
  return {
    stepIndex: Number(match[1]),
    actionType: match[2],
    path: '',
    selector: match[3] === '-' ? '' : match[3],
    payloadHash: match[4],
  };
}

export function approvalSummary(effect: MaterialEffect): string {
  const label = effect.label?.trim() ?? '';
  const summary =
    label.length > 0
      ? label
      : `${effect.actionType} ${effect.formAction ?? effect.selector}`.trim();
  return summary.length <= 500 ? summary : summary.slice(0, 500);
}
