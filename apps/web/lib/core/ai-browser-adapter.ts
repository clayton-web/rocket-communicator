import {
  classifyAction,
  sameFixtureOrigin,
  validatePlannerAction,
  type PlannerAction,
  type PlannerElement,
} from '@/lib/core/rules';
import type { MaterialEffect } from '@/lib/core/rules';
import { budgetBreach, type BudgetUsage, type ExecutionBudget } from '@/lib/core/rules';
import { injectionSuspected } from '@/lib/core/rules';

export interface BrowserObservation {
  readonly url: string;
  readonly path: string;
  readonly untrustedText: string;
  readonly elements: readonly PlannerElement[];
  readonly verificationText: string | null;
}

export interface BrowserSession {
  readonly origin: string;
  observe(): Promise<BrowserObservation>;
  act(action: PlannerAction): Promise<void>;
  close(): Promise<void>;
  /** Trusted fixture outcome. Not read from page-controlled attributes. */
  trustedOutcome?: () => string | null;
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

export interface LoopPlannerResult {
  readonly action: unknown;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number } | null;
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
  readonly reserve: (promptChars: number) => Promise<'ok' | 'refused' | 'existing'>;
  readonly plan: (prompt: string) => Promise<LoopPlannerResult>;
  readonly settle: (usage: { inputTokens: number; outputTokens: number } | null) => Promise<void>;
  readonly payloadHash: (text: string) => string;
  readonly isCancelled?: () => Promise<boolean>;
  readonly permissionsHash: string;
  readonly readOnlyRetries?: number;
}): Promise<LoopResult> {
  const now = input.now ?? Date.now;
  const stepsLog: StepRecord[] = [];
  let steps = 0;
  let retries = input.readOnlyRetries ?? 0;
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

  for (;;) {
    if (input.isCancelled && (await input.isCancelled())) {
      return stop('cancelled', 'cancelled', 'unknown');
    }
    const nextSteps = steps + 1;
    const breach = budgetBreach(
      usage(nextSteps, duration(), retries, input.budget.maxEstimatedCostUsd),
      input.budget,
    );
    if (breach === 'steps' || breach === 'duration' || nextSteps > input.budget.maxSteps) {
      return stop('budget_breach', `budget_${breach ?? 'steps'}`, 'none_recorded');
    }
    let observation: BrowserObservation;
    try {
      observation = await input.session.observe();
    } catch {
      return stop('execution_error', 'observe_failed', 'unknown');
    }
    if (injectionSuspected(observation.untrustedText)) {
      return stop('injection_suspected', 'injection_suspected', 'none_recorded');
    }
    const prepared = input.preparePrompt(observation);
    if (typeof prepared !== 'string') {
      return stop(prepared.failure, prepared.failure, 'none_recorded');
    }
    const reserved = await input.reserve(prepared.length);
    if (reserved === 'refused') {
      return stop('budget_breach', 'budget_estimated_cost', 'none_recorded');
    }
    if (reserved === 'existing') {
      return stop('outcome_uncertain', 'duplicate_provider_call', 'unknown');
    }
    let planned: LoopPlannerResult;
    try {
      planned = await input.plan(prepared);
    } catch {
      await input.settle(null);
      return stop('outcome_uncertain', 'provider_uncertain', 'unknown');
    }
    await input.settle(planned.usage);
    const validated = validatePlannerAction(planned.action);
    if (!validated.ok) {
      return stop('policy_rejection', 'invalid_action', 'none_recorded');
    }
    const action = validated.action;
    if (action.type === 'navigate' && !sameFixtureOrigin(action.url, input.session.origin)) {
      return stop('origin_denied', 'origin_denied', 'none_recorded');
    }
    const selector = 'selector' in action ? action.selector : '';
    const element = selector
      ? (observation.elements.find((item) => item.selector === selector) ?? null)
      : null;
    const actionClass = classifyAction(action, element);
    if (actionClass === 'ambiguous') {
      return stop('policy_rejection', 'ambiguous_action', 'none_recorded');
    }
    const payloadText =
      action.type === 'type' ? action.text : action.type === 'select' ? action.value : '';
    const step: StepRecord = {
      stepIndex: nextSteps,
      actionType: action.type,
      path: action.type === 'navigate' ? new URL(action.url).pathname : observation.path,
      selector,
      payloadHash: input.payloadHash(payloadText),
    };
    stepsLog.push(step);
    steps = nextSteps;
    if (actionClass === 'consequential') {
      if (!element) return stop('policy_rejection', 'ambiguous_action', 'none_recorded');
      const effect: MaterialEffect = {
        actionType: action.type,
        origin: input.session.origin,
        path: observation.path,
        selector: element.selector,
        elementIdentity: element.identity,
        accessibleName: element.accessibleName,
        formAction: element.formAction,
        formMethod: element.formMethod,
        payloadHash: step.payloadHash,
      };
      return {
        kind: 'pause',
        effect,
        steps,
        durationMs: duration(),
        stepsLog,
      };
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
    try {
      await input.session.act(action);
    } catch {
      return stop('outcome_uncertain', 'act_failed', 'unknown');
    }
    if (steps >= input.budget.maxSteps) {
      return stop('budget_breach', 'budget_steps', 'none_recorded');
    }
  }
}

function usage(
  steps: number,
  durationMs: number,
  retries: number,
  estimatedCostUsd: number,
): BudgetUsage {
  return { steps, aiTokens: 0, durationMs, retries, estimatedCostUsd };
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
