import {
  classifyAction,
  exactOriginAllowed,
  materialPayloadHash,
  normalizeFormMethod,
  sameFixtureOrigin,
  validatePlannerAction,
  type PlannerAction,
  type PlannerElement,
} from '@/lib/core/rules';
import type { MaterialEffect } from '@/lib/core/rules';
import { budgetBreach, type BudgetUsage, type ExecutionBudget } from '@/lib/core/rules';
import { injectionSuspected } from '@/lib/core/rules';

export interface FormValue {
  readonly name: string;
  readonly value: string;
}

export interface BrowserObservation {
  readonly url: string;
  readonly path: string;
  readonly untrustedText: string;
  readonly elements: readonly PlannerElement[];
  readonly verificationText: string | null;
  /** Trusted read-back of live form controls. Empty when the page has none. */
  readonly formValues?: readonly FormValue[];
}

export interface BrowserSession {
  readonly origin: string;
  observe(): Promise<BrowserObservation>;
  act(action: PlannerAction): Promise<void>;
  close(): Promise<void>;
  /** Trusted fixture outcome. Not read from page-controlled attributes. */
  trustedOutcome?: () => string | null;
  /** Set when confinement blocked a request. The loop stops. */
  confinementViolation?: () => string | null;
}

export interface StepRecord {
  readonly stepIndex: number;
  readonly actionType: string;
  readonly path: string;
  readonly selector: string;
  readonly payloadHash: string;
}

export type LoopResult =
  | {
      readonly kind: 'claim';
      readonly claim: string;
      readonly steps: number;
      readonly durationMs: number;
      readonly stepsLog: readonly StepRecord[];
    }
  | {
      readonly kind: 'pause';
      readonly effect: MaterialEffect;
      readonly steps: number;
      readonly durationMs: number;
      readonly stepsLog: readonly StepRecord[];
    }
  | {
      readonly kind: 'stop';
      readonly outcomeKind: string;
      readonly errorClass: string;
      readonly steps: number;
      readonly durationMs: number;
      readonly stepsLog: readonly StepRecord[];
      readonly externalAction: 'unknown' | 'none_recorded';
    };

export type ReserveDecision =
  | 'ok'
  | 'existing'
  | 'task'
  | 'organization_month'
  | 'global_month'
  | 'evaluation'
  | 'unknown_price'
  | 'prompt_bound'
  | 'call_cap'
  | 'duration'
  | 'refused';

export interface LoopPlannerResult {
  readonly action: unknown;
  readonly usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly source?: 'provider' | 'estimated';
  } | null;
  readonly model?: string | null;
}

/**
 * Bounded observe → plan → gate → act loop.
 * Consequential classification, origin checks, and injection stops are trusted code.
 * Delimiters in the prompt are not the security boundary.
 */
export async function runBrowserLoop(input: {
  readonly session: BrowserSession;
  readonly budget: ExecutionBudget;
  readonly startedMs: number;
  readonly now?: () => number;
  readonly preparePrompt: (observation: BrowserObservation) => string | { failure: string };
  readonly reserve: (
    prompt: string,
    meta?: { readonly callClass: 'planning' | 'replan' },
  ) => Promise<ReserveDecision>;
  readonly plan: (prompt: string) => Promise<LoopPlannerResult>;
  readonly settle: (
    usage: { inputTokens: number; outputTokens: number; source?: 'provider' | 'estimated' } | null,
  ) => Promise<void>;
  readonly release?: () => Promise<void>;
  readonly payloadHash: (text: string) => string;
  readonly aiTokensSpent?: number;
  readonly isCancelled?: () => Promise<boolean>;
  readonly permissionsHash: string;
  readonly readOnlyRetries?: number;
}): Promise<LoopResult> {
  const now = input.now ?? Date.now;
  const stepsLog: StepRecord[] = [];
  let steps = 0;
  let retries = input.readOnlyRetries ?? 0;
  let aiTokens = input.aiTokensSpent ?? 0;
  let replanned = false;
  const duration = () => now() - input.startedMs;
  const stop = (
    outcomeKind: string,
    errorClass: string,
    externalAction: 'unknown' | 'none_recorded',
  ): LoopResult => ({
    kind: 'stop',
    outcomeKind,
    errorClass,
    steps,
    durationMs: duration(),
    stepsLog,
    externalAction,
  });
  const refusal = (decision: ReserveDecision): LoopResult | null => {
    if (decision === 'ok') return null;
    if (decision === 'existing') {
      return stop('outcome_uncertain', 'duplicate_provider_call', 'unknown');
    }
    if (decision === 'prompt_bound') {
      return stop('policy_rejection', 'prompt_bound', 'none_recorded');
    }
    if (decision === 'unknown_price') {
      return stop('budget_breach', 'unknown_price', 'none_recorded');
    }
    if (decision === 'call_cap') {
      return stop('budget_breach', 'budget_call_cap', 'none_recorded');
    }
    if (decision === 'duration') {
      return stop('budget_breach', 'budget_duration', 'none_recorded');
    }
    return stop('budget_breach', `budget_${decision}`, 'none_recorded');
  };
  const noteUsage = (
    usageRow: { inputTokens: number; outputTokens: number } | null,
  ): LoopResult | null => {
    if (usageRow) {
      aiTokens += Math.max(0, usageRow.inputTokens) + Math.max(0, usageRow.outputTokens);
    }
    if (aiTokens > input.budget.maxAiTokens) {
      return stop('budget_breach', 'budget_ai_tokens', 'none_recorded');
    }
    return null;
  };

  for (;;) {
    if (input.isCancelled && (await input.isCancelled())) {
      return stop('cancelled', 'cancelled', 'unknown');
    }
    if (input.session.confinementViolation?.()) {
      return stop('origin_denied', 'confinement', 'none_recorded');
    }
    const nextSteps = steps + 1;
    const breach = budgetBreach(
      spendUsage(nextSteps, aiTokens, duration(), retries, input.budget.maxEstimatedCostUsd),
      input.budget,
    );
    if (
      breach === 'steps' ||
      breach === 'duration' ||
      breach === 'ai_tokens' ||
      nextSteps > input.budget.maxSteps
    ) {
      return stop('budget_breach', `budget_${breach ?? 'steps'}`, 'none_recorded');
    }
    let observation: BrowserObservation;
    try {
      observation = await input.session.observe();
    } catch {
      return stop('execution_error', 'observe_failed', 'unknown');
    }
    if (input.session.confinementViolation?.()) {
      return stop('origin_denied', 'confinement', 'none_recorded');
    }
    if (injectionSuspected(observation.untrustedText)) {
      return stop('injection_suspected', 'injection_suspected', 'none_recorded');
    }
    const prepared = input.preparePrompt(observation);
    if (typeof prepared !== 'string') {
      return stop(prepared.failure, prepared.failure, 'none_recorded');
    }
    const reserved = await input.reserve(prepared, { callClass: 'planning' });
    const reservedStop = refusal(reserved);
    if (reservedStop) return reservedStop;
    let planned: LoopPlannerResult;
    try {
      planned = await input.plan(prepared);
    } catch {
      await input.settle(null);
      return stop('outcome_uncertain', 'provider_uncertain', 'unknown');
    }
    await input.settle(planned.usage);
    const tokenStop = noteUsage(planned.usage);
    if (tokenStop) return tokenStop;
    let validated = validatePlannerAction(planned.action);
    if (!validated.ok && !replanned) {
      replanned = true;
      const replanReserved = await input.reserve(prepared, { callClass: 'replan' });
      const replanStop = refusal(replanReserved);
      if (replanStop) return replanStop;
      try {
        planned = await input.plan(prepared);
      } catch {
        await input.settle(null);
        return stop('outcome_uncertain', 'provider_uncertain', 'unknown');
      }
      await input.settle(planned.usage);
      const replanTokens = noteUsage(planned.usage);
      if (replanTokens) return replanTokens;
      validated = validatePlannerAction(planned.action);
    }
    if (!validated.ok) {
      return stop('policy_rejection', 'invalid_action', 'none_recorded');
    }
    const action = validated.action;
    if (
      action.type === 'navigate' &&
      (!sameFixtureOrigin(action.url, input.session.origin) ||
        !exactOriginAllowed(action.url, [input.session.origin]))
    ) {
      return stop('origin_denied', 'origin_denied', 'none_recorded');
    }
    const selector = 'selector' in action ? action.selector : '';
    const element = selector
      ? (observation.elements.find((item) => item.selector === selector) ?? null)
      : null;
    const actionClass = classifyAction(action, element);
    if (actionClass === 'ambiguous' && (action.type !== 'click' || !element)) {
      return stop('policy_rejection', 'ambiguous_action', 'none_recorded');
    }
    const payloadHash = materialPayloadHash(observation.formValues ?? [], input.payloadHash);
    const step: StepRecord = {
      stepIndex: nextSteps,
      actionType: action.type,
      path: action.type === 'navigate' ? new URL(action.url).pathname : observation.path,
      selector,
      payloadHash,
    };
    stepsLog.push(step);
    steps = nextSteps;
    if (actionClass === 'consequential' || actionClass === 'ambiguous') {
      if (action.type === 'navigate') {
        const url = new URL(action.url);
        const effect: MaterialEffect = {
          actionType: action.type,
          origin: input.session.origin,
          path: observation.path,
          selector: '',
          elementIdentity: '',
          accessibleName: '',
          formAction: `${url.pathname}${url.search}${url.hash}`,
          formMethod: 'get',
          payloadHash,
        };
        return { kind: 'pause', effect, steps, durationMs: duration(), stepsLog };
      }
      if (!element) return stop('policy_rejection', 'ambiguous_action', 'none_recorded');
      const effect: MaterialEffect = {
        actionType: action.type,
        origin: input.session.origin,
        path: observation.path,
        selector: element.selector,
        elementIdentity: element.identity,
        accessibleName: element.accessibleName,
        formAction: element.formAction,
        formMethod: normalizeFormMethod(element.formMethod),
        payloadHash,
      };
      return { kind: 'pause', effect, steps, durationMs: duration(), stepsLog };
    }
    if (action.type === 'finish') {
      return {
        kind: 'claim',
        claim: action.claim,
        steps,
        durationMs: duration(),
        stepsLog,
      };
    }
    let acted = false;
    let attempts = 0;
    while (!acted) {
      try {
        await input.session.act(action);
        acted = true;
      } catch {
        retries += 1;
        attempts += 1;
        if (
          retries > input.budget.maxReadOnlyRetries ||
          attempts > input.budget.maxReadOnlyRetries
        ) {
          const retryBreach = budgetBreach(
            spendUsage(steps, aiTokens, duration(), retries, input.budget.maxEstimatedCostUsd),
            input.budget,
          );
          if (retryBreach === 'retries') {
            return stop('budget_breach', 'budget_retries', 'none_recorded');
          }
          return stop('outcome_uncertain', 'act_failed', 'unknown');
        }
      }
    }
    if (input.session.confinementViolation?.()) {
      return stop('origin_denied', 'confinement', 'unknown');
    }
    if (steps >= input.budget.maxSteps) {
      return stop('budget_breach', 'budget_steps', 'none_recorded');
    }
  }
}

function spendUsage(
  steps: number,
  aiTokens: number,
  durationMs: number,
  retries: number,
  estimatedCostUsd: number,
): BudgetUsage {
  return { steps, aiTokens, durationMs, retries, estimatedCostUsd };
}

export async function replayReadOnlySteps(input: {
  readonly session: BrowserSession;
  readonly steps: readonly StepRecord[];
  readonly consequentialSelector: string;
}): Promise<boolean> {
  for (const step of input.steps) {
    if (
      step.selector === input.consequentialSelector &&
      step.actionType !== 'navigate' &&
      step.actionType !== 'read'
    ) {
      continue;
    }
    if (step.actionType === 'finish' || step.actionType === 'request_approval') continue;
    try {
      if (step.actionType === 'navigate') {
        await input.session.act({ type: 'navigate', url: `${input.session.origin}${step.path}` });
      } else if (step.actionType === 'click' || step.actionType === 'read') {
        await input.session.act({ type: step.actionType, selector: step.selector });
      } else if (step.actionType === 'type') {
        return false;
      } else if (step.actionType === 'select') {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}
