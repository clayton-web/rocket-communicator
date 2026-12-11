import { AiProviderError } from '@aicaa/ai';
import {
  blankSignals,
  buildUsageRows,
  calculatedCostUsd,
  originAllowed,
  progressDecision,
  signalsShowProgress,
  type ModelPrice,
  type ProgressAction,
  type ProgressSignals,
  type SpendLimitConfig,
} from '@aicaa/rocket-core';
import { assertS2Budget, assertS2Spend, screenUntrusted } from '@aicaa/s2-action';
import type { ComputerAction, ComputerBrowser, ComputerProvider } from './action.js';
import { COMPUTER_PROVIDERS } from './action.js';
import {
  createMemoryS2Gate,
  type OwnerApproval,
  type PreparedAction,
  type S2ActionPort,
} from './gate.js';
import { parseComputerResponse } from './parse.js';

export interface OperatorAttribution {
  readonly requestId: string;
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly organizationId: string;
  readonly actorId: string;
}

export interface OperatorStart {
  readonly task: string;
  readonly permittedOrigins: readonly string[];
  readonly attribution: OperatorAttribution;
  readonly spend: {
    readonly taskUsd: number;
    readonly organizationMonthUsd: number;
    readonly globalMonthUsd: number;
  };
  readonly publicKeyPem: string;
  /** Missing limits refuse. Pass SPEND_LIMITS_OFF when this run has no dollar cap. */
  readonly limits?: SpendLimitConfig;
}

export type StepInput =
  | { readonly response: unknown; readonly signals?: ProgressSignals }
  | { readonly approval: OwnerApproval };

export interface ActionNote {
  readonly step: number;
  readonly kind: string;
  readonly disposition: 'read_only' | 'prepared' | 'executed' | 'unverified' | 'refused';
}

export interface UsageReport {
  readonly browserSeconds: number;
  readonly browserTimeSource: 'estimated';
  readonly steps: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly tokenSource: 'reported' | 'unavailable';
  readonly costUsd: 0;
  readonly taskLimitUsd: number | null;
  readonly rows: ReturnType<typeof buildUsageRows>;
}

export interface Checkpoint {
  readonly status: 'running' | 'awaiting_approval' | 'stopped';
  readonly steps: number;
  readonly pendingActionId: string | null;
  readonly stopReason: string | null;
  readonly actions: readonly ActionNote[];
}

type StepOk =
  | { readonly ok: true; readonly disposition: 'read_only' | 'no_action'; readonly steps: number }
  | {
      readonly ok: true;
      readonly disposition: 'awaiting_approval';
      readonly steps: number;
      readonly prepared: PreparedAction;
    }
  | {
      readonly ok: true;
      readonly disposition: 'executed' | 'unverified';
      readonly steps: number;
      readonly id: string;
    };

export type StepResult =
  StepOk | { readonly ok: false; readonly reason: string; readonly steps: number };

export interface Operator {
  start(input: OperatorStart): { ok: true } | { ok: false; reason: string };
  step(input: StepInput): Promise<StepResult>;
  checkpoint(): { ok: true; checkpoint: Checkpoint } | { ok: false; reason: 'not-started' };
  stop(reason: string): { ok: true } | { ok: false; reason: string };
  usage(): { ok: true; report: UsageReport } | { ok: false; reason: 'not-started' };
}

export interface OperatorOptions {
  readonly provider: ComputerProvider;
  readonly browser: ComputerBrowser;
  /** A non-empty endpoint is a live provider. This stage refuses it. */
  readonly endpoint?: string | null;
  /** A non-empty API key is a live provider. This stage refuses it. */
  readonly apiKey?: string | null;
  /**
   * Required. An omitted, null, or non-zero price is refused.
   * The only accepted price in this stage is zero.
   */
  readonly price: ModelPrice | null;
  readonly now?: () => number;
  /** Real S2 gate. Required unless `unsafeInProcessTestGate` is set. */
  readonly gate?: S2ActionPort;
  /**
   * Test-only. Builds the in-process stand-in, which reports `unverified`.
   * It is not the S2 gate.
   */
  readonly unsafeInProcessTestGate?: boolean;
}

const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

function configured(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

function zeroPrice(price: ModelPrice | null | undefined): ModelPrice {
  if (
    price == null ||
    !Number.isFinite(price.inputUsdPerToken) ||
    !Number.isFinite(price.outputUsdPerToken)
  ) {
    throw new AiProviderError('AI_INVALID_CREDENTIALS', 'configuration', 'unknown-price');
  }
  if (price.inputUsdPerToken !== 0 || price.outputUsdPerToken !== 0) {
    throw new AiProviderError('AI_INSUFFICIENT_QUOTA', 'permanent', 'nonzero-price');
  }
  return { inputUsdPerToken: 0, outputUsdPerToken: 0 };
}

function originEntry(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.username === '' &&
      url.password === '' &&
      (url.pathname === '' || url.pathname === '/') &&
      url.search === '' &&
      url.hash === ''
    );
  } catch {
    return false;
  }
}

function finiteSpend(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function suspicious(prose: readonly string[], actions: readonly ComputerAction[]): boolean {
  const chunks = [...prose];
  for (const action of actions) {
    if (action.kind === 'type') chunks.push(action.text);
    if (action.kind === 'navigate') chunks.push(action.url);
    if (action.kind === 'key') chunks.push(action.keys.join(' '));
  }
  return chunks.some((text) => screenUntrusted(text) !== 'ok');
}

/**
 * One computer-use session. Providers differ only in the recorded response
 * each `step` parses. Consequential effects go through S2 prepare, then an
 * owner signature, then one execute. Read-only actions call the browser.
 */
export function createOperator(options: OperatorOptions): Operator {
  if (!COMPUTER_PROVIDERS.includes(options.provider)) {
    throw new AiProviderError('AI_UNSUPPORTED_RESPONSE', 'permanent', 'provider');
  }
  if (configured(options.endpoint) || configured(options.apiKey)) {
    throw new AiProviderError('AI_DISABLED', 'configuration', 'live-provider');
  }
  const price = zeroPrice(options.price);
  if (options.gate && options.unsafeInProcessTestGate) {
    throw new AiProviderError('AI_INVALID_CREDENTIALS', 'configuration', 'gate');
  }
  if (!options.gate && options.unsafeInProcessTestGate !== true) {
    throw new AiProviderError('AI_DISABLED', 'configuration', 'gate-required');
  }
  const now = options.now ?? Date.now;
  let status: 'idle' | 'running' | 'awaiting_approval' | 'stopped' = 'idle';
  let gate: S2ActionPort | null = null;
  let startedAt = 0;
  let steps = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let tokenReports = 0;
  let pending: PreparedAction | null = null;
  let stopReason: string | null = null;
  let spend = { taskUsd: 0, organizationMonthUsd: 0, globalMonthUsd: 0 };
  let spendLimits: SpendLimitConfig | undefined;
  let attribution: OperatorAttribution | null = null;
  let origins: readonly string[] = [];
  let activeMs = 0;
  let activeMark = 0;
  let activePaused = false;
  const notes: ActionNote[] = [];
  const progressHistory: { action: ProgressAction | null; signals: ProgressSignals }[] = [];

  const activeElapsed = (): number =>
    activePaused ? activeMs : activeMs + Math.max(0, now() - activeMark);

  const pauseActive = (): void => {
    if (activePaused) return;
    activeMs += Math.max(0, now() - activeMark);
    activePaused = true;
  };

  const resumeActive = (): void => {
    if (!activePaused) return;
    activeMark = now();
    activePaused = false;
  };

  const progressAction = (action: ComputerAction): ProgressAction | null => {
    if (action.kind === 'screenshot') return null;
    if (action.kind === 'click') {
      const target =
        action.target.kind === 'point'
          ? `${action.target.x},${action.target.y}`
          : action.target.ref;
      return {
        type: 'click',
        target,
        arguments: `${action.button}:${action.clicks}:${action.modified}`,
      };
    }
    if (action.kind === 'type') return { type: 'type', target: '', arguments: action.text };
    if (action.kind === 'navigate') return { type: 'navigate', target: action.url, arguments: '' };
    if (action.kind === 'scroll') {
      return { type: 'scroll', target: '', arguments: `${action.dx},${action.dy}` };
    }
    return { type: 'key', target: '', arguments: action.keys.join('+') };
  };

  const noteProgress = (
    actions: readonly ComputerAction[],
    signals: ProgressSignals | undefined,
  ): string | null => {
    const meaningful = actions
      .map(progressAction)
      .filter((item): item is ProgressAction => item !== null);
    if (meaningful.length === 0 && signals === undefined) return null;
    const recorded = meaningful.length > 0 ? meaningful : [null];
    const previous = progressHistory.at(-1)?.signals ?? blankSignals();
    const snapshot = signals ?? previous;
    if (signals !== undefined && signalsShowProgress(previous, snapshot)) {
      progressHistory.push({ action: recorded[0] ?? null, signals: snapshot });
    } else {
      for (const action of recorded) progressHistory.push({ action, signals: previous });
    }
    const decision = progressDecision(blankSignals(), progressHistory);
    if (!decision.stop) return null;
    stopReason = decision.reason;
    status = 'stopped';
    return decision.reason;
  };

  const refused = (reason: string): StepResult => ({ ok: false, reason, steps });

  const note = (kind: string, disposition: ActionNote['disposition']): void => {
    steps += 1;
    notes.push({ step: steps, kind, disposition });
  };

  const budgetBlock = (extra: number): string | null => {
    const breach = assertS2Budget({
      steps: steps + extra,
      aiTokens: 0,
      durationMs: activeElapsed(),
      retries: 0,
      estimatedCostUsd: 0,
    });
    return breach.ok ? null : breach.reason;
  };

  return {
    start(input) {
      if (status !== 'idle') return { ok: false, reason: 'already-started' };
      const task = input.task.trim();
      if (task.length === 0 || task.length > 2_000) return { ok: false, reason: 'task' };
      if (
        !input.permittedOrigins.every(originEntry) ||
        input.permittedOrigins.length > 16 ||
        !ID_PATTERN.test(input.attribution.requestId) ||
        !ID_PATTERN.test(input.attribution.capabilityId) ||
        !ID_PATTERN.test(input.attribution.capabilityVersion) ||
        !ID_PATTERN.test(input.attribution.organizationId) ||
        !ID_PATTERN.test(input.attribution.actorId) ||
        !finiteSpend(input.spend.taskUsd) ||
        !finiteSpend(input.spend.organizationMonthUsd) ||
        !finiteSpend(input.spend.globalMonthUsd) ||
        !input.publicKeyPem.includes('PUBLIC KEY')
      ) {
        return { ok: false, reason: 'start' };
      }
      const allowed = assertS2Spend({ cost: '0', ...input.spend, limits: input.limits });
      if (!allowed.ok) return { ok: false, reason: allowed.reason };
      spend = input.spend;
      spendLimits = input.limits;
      attribution = input.attribution;
      origins = input.permittedOrigins;
      gate =
        options.gate ??
        createMemoryS2Gate({
          publicKeyPem: input.publicKeyPem,
          dispatch: (effect) => options.browser.dispatch(effect),
          spend,
          limits: input.limits,
        });
      startedAt = now();
      activeMark = startedAt;
      activePaused = false;
      status = 'running';
      return { ok: true };
    },

    async step(input) {
      if (status === 'idle') return refused('not-started');
      if (status === 'stopped') return refused('stopped');
      const active = gate;
      if (!active) return refused('not-started');
      const blocked = budgetBlock(0);
      if (blocked) return refused(blocked);
      if ('approval' in input && 'response' in input) return refused('invalid-step');
      if ('approval' in input) {
        const approval = input.approval;
        if (!approval || typeof approval.payload !== 'string' || approval.signature == null) {
          return refused('invalid-step');
        }
        if (!pending) return refused('no-ticket');
        const authorized = active.authorize(pending.id, approval, now());
        if (!authorized.ok) {
          if (authorized.reason === 'expired') {
            pending = null;
            resumeActive();
            status = 'running';
          }
          return refused(authorized.reason);
        }
        const executed = await active.execute(pending.id, now());
        const id = pending.id;
        if (!executed.ok) {
          pending = null;
          resumeActive();
          status = 'running';
          return refused(executed.reason);
        }
        const disposition = executed.verification === 'verified' ? 'executed' : 'unverified';
        notes.push({ step: steps, kind: 'effect', disposition });
        pending = null;
        resumeActive();
        status = 'running';
        return { ok: true, disposition, steps, id };
      }
      if (!('response' in input)) return refused('invalid-step');
      if (pending) return refused('awaiting-approval');
      const parsed = parseComputerResponse(options.provider, input.response);
      if (!parsed.ok) {
        if (budgetBlock(1)) return refused(budgetBlock(1) ?? 'budget_steps');
        note('invalid', 'refused');
        return refused(parsed.reason);
      }
      if (suspicious(parsed.prose, parsed.actions)) {
        if (budgetBlock(1)) return refused(budgetBlock(1) ?? 'budget_steps');
        note('model', 'refused');
        return refused('injection_suspected');
      }
      if (parsed.usage.reportedCost !== null && parsed.usage.reportedCost !== '0') {
        const quoted = assertS2Spend({
          cost: parsed.usage.reportedCost,
          ...spend,
          limits: spendLimits,
        });
        return refused(quoted.ok ? 'local-zero-budget' : quoted.reason);
      }
      const cost = calculatedCostUsd({
        inputTokens: parsed.usage.inputTokens,
        outputTokens: parsed.usage.outputTokens,
        price,
      });
      if (cost !== 0) return refused('local-zero-budget');
      const settled = assertS2Spend({ cost: '0', ...spend, limits: spendLimits });
      if (!settled.ok) return refused(settled.reason);
      inputTokens += parsed.usage.inputTokens;
      outputTokens += parsed.usage.outputTokens;
      tokenReports += 1;
      if (parsed.actions.length === 0) {
        if (budgetBlock(1)) return refused(budgetBlock(1) ?? 'budget_steps');
        note('none', 'read_only');
        if ('signals' in input && input.signals) {
          const stalled = noteProgress([], input.signals);
          if (stalled) return refused(stalled);
        }
        return { ok: true, disposition: 'no_action', steps };
      }
      for (const action of parsed.actions) {
        if (budgetBlock(1)) return refused(budgetBlock(1) ?? 'budget_steps');
        if (action.kind === 'navigate' && !originAllowed(action.url, origins)) {
          note('navigate', 'refused');
          return refused('origin_denied');
        }
        if (action.kind === 'screenshot') {
          try {
            await options.browser.performReadOnly(action);
          } catch {
            note('screenshot', 'refused');
            return refused('execution_error');
          }
          note('screenshot', 'read_only');
          continue;
        }
        let preview;
        try {
          preview = await options.browser.preview(action);
        } catch {
          note(action.kind, 'refused');
          return refused('execution_error');
        }
        const needsEffect = action.kind === 'click' && action.modified;
        if (preview.class === 'ambiguous' || (needsEffect && preview.class !== 'consequential')) {
          note(action.kind, 'refused');
          return refused('ambiguous');
        }
        if (preview.class === 'consequential') {
          const prepared = active.prepare(preview.effect, now());
          if (!prepared.ok) {
            note(action.kind, 'refused');
            return refused(prepared.reason);
          }
          pending = prepared.action;
          pauseActive();
          status = 'awaiting_approval';
          note(action.kind, 'prepared');
          return {
            ok: true,
            disposition: 'awaiting_approval',
            steps,
            prepared: prepared.action,
          };
        }
        try {
          await options.browser.performReadOnly(action);
        } catch {
          note(action.kind, 'refused');
          return refused('execution_error');
        }
        note(action.kind, 'read_only');
      }
      const stalled = noteProgress(parsed.actions, 'signals' in input ? input.signals : undefined);
      if (stalled) return refused(stalled);
      return { ok: true, disposition: 'read_only', steps };
    },

    checkpoint() {
      if (status === 'idle') return { ok: false, reason: 'not-started' };
      return {
        ok: true,
        checkpoint: {
          status,
          steps,
          pendingActionId: pending?.id ?? null,
          stopReason,
          actions: notes,
        },
      };
    },

    stop(reason) {
      if (status === 'idle') return { ok: false, reason: 'not-started' };
      if (status === 'stopped') return { ok: false, reason: 'stopped' };
      if (typeof reason !== 'string' || reason.trim().length === 0 || reason.length > 200) {
        return { ok: false, reason: 'stop' };
      }
      if (pending && gate) gate.cancel(pending.id, reason);
      pending = null;
      stopReason = reason.trim();
      status = 'stopped';
      return { ok: true };
    },

    usage() {
      if (status === 'idle' || !attribution) return { ok: false, reason: 'not-started' };
      const durationMs = Math.max(0, activeElapsed());
      return {
        ok: true,
        report: {
          browserSeconds: durationMs / 1000,
          browserTimeSource: 'estimated',
          steps,
          inputTokens,
          outputTokens,
          tokenSource: tokenReports > 0 ? 'reported' : 'unavailable',
          costUsd: 0,
          taskLimitUsd: spendLimits?.taskLimitUsd ?? null,
          rows: buildUsageRows({
            requestId: attribution.requestId,
            capabilityId: attribution.capabilityId,
            capabilityVersion: attribution.capabilityVersion,
            organizationId: attribution.organizationId,
            actorId: attribution.actorId,
            durationMs,
            steps,
          }),
        },
      };
    },
  };
}
