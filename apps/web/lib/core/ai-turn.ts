import { createHmac, randomBytes } from 'node:crypto';

import type { CoreStatus, DbClient } from '@aicaa/db';

import { loadCoreIndex } from './core-db';
import { logOperationalFailure } from '@/lib/observability/failure';

import {
  runBrowserLoop,
  UnattributedEffect,
  type BrowserSession,
  type StepRecord,
} from './ai-browser-adapter';
import { createS1Planner } from './ai-planner-transport';
import {
  assessTrustedStart,
  openProductExecutionSession,
  refusalReference,
  requestCanonical,
  type ConfinedSession,
} from './confined-session';
import { sha256Hex } from './digest';
import { loadInstructionText } from './instruction-loader';
import {
  AI_BROWSER_BUDGET,
  BROWSER_ACTION_TIMEOUT_MS,
  CORE_CAPABILITY_REGISTRY,
  CORE_INSTRUCTION_CATALOG,
  CURRENT_INSTRUCTION_REVISION,
  DEFAULT_APPROVAL_TTL_MS,
  MAX_OBJECTIVE_CHARS,
  MAX_PROVIDER_CALLS_PER_RUN,
  OD3_CEILINGS,
  PROMPT_ASSEMBLY_VERSION,
  checkDelegationPolicy,
  actionHash,
  activeTimeUnresolved,
  approvalSummary,
  assemblePlannerPrompt,
  buildContextManifest,
  buildUsageRows,
  calculatedCostUsd,
  judgeVerification,
  manifestDigest,
  materialPayloadHash,
  normalizeFormMethod,
  parseStepAuditNote,
  permissionsHash,
  providerTimeoutMs,
  quoteReservation,
  reconstructionDecision,
  requiredInstructionIds,
  resolveModelPrice,
  retrieveInstructions,
  s2EvaluationOrganizationAllowed,
  selectDeterministicCapability,
  usesBrowser,
  validateClassification,
  verifyInstructionSet,
  type AgentCapability,
  type CallClass,
  type CoreReport,
  type MaterialEffect,
  type ModelPrice,
  type PlannerElement,
  type SpendCeilings,
} from './rules';
import type { ReserveDecision } from './ai-browser-adapter';

export interface ObjectiveTurnCommand {
  organizationId: string;
  actorId: string;
  idempotencyKey: string;
  kind: 'run' | 'report' | 'cancel';
  targetUrl?: string;
  capabilityId?: string;
  objective?: string;
  parentRequestId?: string | null;
}

/** Test fixtures opt in with this. The product path never sets it. */
export const FIXTURE_SESSION: unique symbol = Symbol('rocket-core-fixture-session');

export function withFixtureSession<T extends object>(ports: T): T & { [FIXTURE_SESSION]: true } {
  return { ...ports, [FIXTURE_SESSION]: true };
}

export interface ObjectiveTurnPorts {
  db: DbClient;
  planner?: (prompt: string, signal?: AbortSignal) => Promise<unknown> | unknown;
  sessionFor?: (targetUrl: string) => BrowserSession | Promise<BrowserSession>;
  /** When set, the run builds its session with the product confined constructor. */
  productBrowser?: import('playwright-core').Browser;
  /** Set only by withFixtureSession. Product execution leaves this unset. */
  [FIXTURE_SESSION]?: true;
  prices?: Readonly<Record<string, ModelPrice>>;
  modelProvider?: string;
  modelId?: string;
  approvalTtlMs?: number;
  now?: () => Date;
  registry?: readonly AgentCapability[];
  liveEndpoint?: string | null;
  sourceCommit?: string | null;
  fixtureId?: string | null;
  fixtureContentHash?: string | null;
  ceilings?: SpendCeilings;
  evaluationAllowlist?: readonly string[];
}

interface HeldApprovalSession {
  readonly session: BrowserSession;
  readonly expiresAtMs: number;
}

const heldSessions = new Map<string, HeldApprovalSession>();

export async function holdApprovalSession(
  executionId: string,
  session: BrowserSession,
  expiresAtMs: number,
): Promise<void> {
  const previous = heldSessions.get(executionId);
  if (previous && previous.session !== session) {
    await previous.session.close().catch(() => undefined);
  }
  heldSessions.set(executionId, { session, expiresAtMs });
}

export async function dropHeldApprovalSession(executionId: string): Promise<void> {
  const held = heldSessions.get(executionId);
  if (!held) return;
  heldSessions.delete(executionId);
  await held.session.close().catch(() => undefined);
}

/** Missing or expired is fail-closed. The session is not rebuilt. */
export async function takeHeldApprovalSession(
  executionId: string,
  nowMs: number,
): Promise<BrowserSession | 'missing' | 'expired'> {
  const held = heldSessions.get(executionId);
  if (!held) return 'missing';
  heldSessions.delete(executionId);
  if (held.expiresAtMs <= nowMs) {
    await held.session.close().catch(() => undefined);
    return 'expired';
  }
  return held.session;
}

type Present<T> = (
  requestId: string,
  created: boolean,
  result: { verificationReference: string | null; outcomeKind: string | null } | CoreReport | null,
) => Promise<T>;

function leaseId(): string {
  return `lease_${randomBytes(8).toString('hex')}`;
}

async function writeSteps(
  db: DbClient,
  input: {
    organizationId: string;
    actorId: string;
    requestId: string;
    executionId: string;
    steps: readonly StepRecord[];
    correlationId: string | null;
  },
): Promise<void> {
  for (const step of input.steps) {
    await (
      await loadCoreIndex()
    ).createCoreAuditEvent(db, {
      organizationId: input.organizationId,
      actorKind: 'system',
      ownerId: input.actorId,
      action: 'step_recorded',
      outcome: 'recorded',
      requestId: input.requestId,
      executionId: input.executionId,
      correlationId: input.correlationId,
      note: `step=${step.stepIndex} action=${step.actionType} selector=${step.selector || '-'} payload=${step.payloadHash}`,
    });
  }
}

export async function runObjectiveTurn<T extends { requestId: string; status: CoreStatus }>(
  command: ObjectiveTurnCommand,
  ports: ObjectiveTurnPorts,
  present: Present<T>,
  correlationId: string | null,
): Promise<T> {
  const db = ports.db;
  const registry = ports.registry ?? CORE_CAPABILITY_REGISTRY;
  const now = ports.now ?? (() => new Date());
  if (!s2EvaluationOrganizationAllowed(command.organizationId, ports.evaluationAllowlist)) {
    return refuse(db, command, 'entitlement_denied', present, correlationId);
  }
  if ((command.objective?.length ?? 0) > MAX_OBJECTIVE_CHARS) {
    return refuse(db, command, 'objective_rejected', present, correlationId);
  }
  const selection = selectDeterministicCapability(registry, {
    capabilityId: command.capabilityId ?? null,
    objective: command.objective ?? null,
  });
  if (selection.outcome === 'clarification') {
    return refuse(db, command, selection.reason, present, correlationId);
  }

  let capability: AgentCapability | null =
    selection.outcome === 'selected' ? selection.capability : null;
  const needsClassification = selection.outcome === 'needs_classification';
  const workflowId = capability?.id ?? 'synthetic-ai-browse';
  const workflowVersion = capability?.version ?? '1';
  const objectiveDigest = sha256Hex(command.objective ?? command.capabilityId ?? '');
  const created = await (
    await loadCoreIndex()
  ).createCoreRequest(db, {
    organizationId: command.organizationId,
    actorId: command.actorId,
    source: 'owner',
    derivedDescription: `${workflowId} v${workflowVersion}; objective ${objectiveDigest}`,
    workflowId,
    workflowVersion,
    idempotencyKey: command.idempotencyKey,
    parentId: command.parentRequestId ?? null,
    correlationId,
  });
  if (!created.created) {
    return present(created.record.id, false, null);
  }

  await (
    await loadCoreIndex()
  ).markCoreRequestStatus(db, command.organizationId, created.record.id, 'running');
  const startedAt = now();
  let executionId: string | null = null;
  let browserSession: BrowserSession | undefined;
  let sessionHeld = false;
  try {
    const texts = instructionTexts(
      capability ?? registry.find((entry) => entry.id === 'synthetic-ai-browse')!,
    );
    const verified = verifyInstructionSet({
      ids: texts.ids,
      texts: texts.texts,
      digest: sha256Hex,
    });
    const retrieved = retrieveInstructions({
      capabilityId: (capability ?? registry.find((entry) => entry.id === 'synthetic-ai-browse')!)
        .id,
      capabilityVersion: (
        capability ?? registry.find((entry) => entry.id === 'synthetic-ai-browse')!
      ).version,
      browser: true,
      catalog: CORE_INSTRUCTION_CATALOG,
      knownCapabilityIds: registry.map((entry) => entry.id),
      requiredIds: [
        ...requiredInstructionIds(
          capability ?? registry.find((entry) => entry.id === 'synthetic-ai-browse')!,
        ),
      ],
      digest: sha256Hex,
      currentRevision: CURRENT_INSTRUCTION_REVISION,
    });
    const instructionFailure = !verified.ok
      ? verified.failure
      : retrieved.outcome === 'retrieved'
        ? null
        : retrieved.failure;
    if (instructionFailure) {
      const execution = await (
        await loadCoreIndex()
      ).createCoreExecution(db, {
        requestId: created.record.id,
        organizationId: command.organizationId,
        method: 'browser-ai',
        engine: 'none',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt,
      });
      executionId = execution.id;
      await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status: 'failed',
        completedAt: now(),
        durationMs: now().getTime() - startedAt.getTime(),
        outcomeKind: instructionFailure,
        verificationReference: null,
        errorClass: instructionFailure,
        stepCount: 0,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: instructionFailure,
      });
    }
    if (!verified.ok || retrieved.outcome !== 'retrieved') {
      throw new Error('instruction check did not return');
    }

    const chosen = capability ?? SYNTHETIC_FALLBACK(registry);
    const priced = resolveModelPrice(ports.modelId ?? 'mock-planner', ports.prices ?? null);
    const manifestKey = randomBytes(32);
    const hiddenOrigin = command.targetUrl
      ? createHmac('sha256', manifestKey)
          .update(new URL(command.targetUrl).origin)
          .digest('hex')
          .slice(0, 16)
      : null;
    manifestKey.fill(0);
    const manifest = buildContextManifest({
      capabilityId: chosen.id,
      capabilityVersion: chosen.version,
      instructions: verified.instructions,
      objectiveDigest,
      fixtureOrigin: hiddenOrigin,
      sourceCommit: ports.sourceCommit ?? null,
      fixtureId: ports.fixtureId ?? null,
      fixtureContentHash: ports.fixtureContentHash ?? null,
      modelId: ports.modelId ?? 'mock-planner',
      pricingVersion: priced?.pricingVersion ?? null,
    });
    const execution = await (
      await loadCoreIndex()
    ).createCoreExecution(db, {
      requestId: created.record.id,
      organizationId: command.organizationId,
      method: 'browser-ai',
      engine: 'mock-planner',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt,
      modelProvider: ports.modelProvider ?? 'mock',
      modelId: ports.modelId ?? 'mock-planner',
      contextDigest: manifestDigest(manifest, sha256Hex),
      contextRefs: JSON.parse(JSON.stringify(manifest)),
    });
    executionId = execution.id;

    let sequence = 1;
    const callCounts = { classification: 0, planning: 0, replan: 0 };
    const ceilings = ports.ceilings ?? OD3_CEILINGS;
    const planner = ports.planner
      ? createS1Planner({
          liveEndpoint: ports.liveEndpoint ?? null,
          script: ports.planner,
        })
      : null;
    let lastPrompt = '';
    let lastClass: CallClass = 'planning';
    let lastStarted = 0;
    let lastModel: string | null = null;

    const instructionRef = verified.instructions.map((item) => `${item.id}@${item.pin}`).join(',');

    async function recordCall(input: {
      callSequence: number;
      callClass: CallClass;
      prompt: string;
      latencyMs: number;
      model: string | null;
      usage: {
        inputTokens: number;
        outputTokens: number;
        source?: 'provider' | 'estimated';
      } | null;
    }): Promise<void> {
      const measurement = input.usage
        ? input.usage.source === 'provider'
          ? 'provider_reported'
          : 'estimated'
        : 'unavailable';
      const tokens = input.usage
        ? `${measurement}:${input.usage.inputTokens}/${input.usage.outputTokens}`
        : 'unavailable';
      const note = [
        `seq=${input.callSequence}`,
        `class=${input.callClass}`,
        `source=${ports.sourceCommit ?? 'unsupplied'}`,
        `fixture=${ports.fixtureId ?? '-'}`,
        `fixtureHash=${ports.fixtureContentHash ?? '-'}`,
        `objective=${objectiveDigest}`,
        `instructions=${instructionRef}`,
        `promptDigest=${sha256Hex(input.prompt)}`,
        `model=${input.model ?? ports.modelId ?? 'mock-planner'}`,
        `latencyMs=${input.latencyMs}`,
        `tokens=${tokens}`,
        `measurement=${measurement}`,
        `assembly=${PROMPT_ASSEMBLY_VERSION}`,
      ].join(' ');
      await (
        await loadCoreIndex()
      ).createCoreAuditEvent(db, {
        organizationId: command.organizationId,
        actorKind: 'system',
        ownerId: command.actorId,
        action: 'planner_call',
        outcome: 'recorded',
        requestId: created.record.id,
        executionId: execution.id,
        correlationId,
        note: note.length <= 2000 ? note : note.slice(0, 2000),
      });
    }

    async function gateCall(prompt: string, callClass: CallClass): Promise<ReserveDecision> {
      if (sequence > MAX_PROVIDER_CALLS_PER_RUN) return 'call_cap';
      if (callClass === 'classification' && callCounts.classification >= 1) return 'call_cap';
      if (callClass === 'planning' && callCounts.planning >= 25) return 'call_cap';
      if (callClass === 'replan' && callCounts.replan >= 1) return 'call_cap';
      const quote = quoteReservation({ prompt, price: priced?.price ?? null });
      if (!quote.ok) return quote.reason === 'prompt_bound' ? 'prompt_bound' : 'unknown_price';
      const budgetMs = (capability ?? chosen).budget.maxDurationMs;
      if (providerTimeoutMs(budgetMs - (now().getTime() - startedAt.getTime())) <= 0) {
        return 'duration';
      }
      lastPrompt = prompt;
      lastClass = callClass;
      const reserved = await (
        await loadCoreIndex()
      ).reserveCoreSpend(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        callSequence: sequence,
        callClass,
        reservationUsd: quote.usd,
        pricingVersion: priced?.pricingVersion ?? null,
        now: now(),
        limits: {
          taskUsd: ceilings.taskUsd,
          organizationMonthUsd: ceilings.organizationMonthUsd,
          globalMonthUsd: ceilings.globalMonthUsd,
          evaluationUsd: ceilings.evaluationUsd,
        },
      });
      if (reserved.outcome === 'existing') return 'existing';
      if (reserved.outcome === 'refused') return reserved.reason;
      return 'ok';
    }

    function noteClass(callClass: CallClass): void {
      if (callClass === 'classification') callCounts.classification += 1;
      else if (callClass === 'replan') callCounts.replan += 1;
      else callCounts.planning += 1;
    }

    if (needsClassification) {
      if (!planner) {
        await commitTerminal(db, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          status: 'failed',
          completedAt: now(),
          durationMs: now().getTime() - startedAt.getTime(),
          outcomeKind: 'planner_unconfigured',
          verificationReference: null,
          errorClass: 'planner_unconfigured',
          stepCount: 0,
        });
        return present(created.record.id, true, {
          verificationReference: null,
          outcomeKind: 'planner_unconfigured',
        });
      }
      const prompt = assemblePlannerPrompt({
        purpose: 'classify',
        capabilityId: chosen.id,
        capabilityVersion: chosen.version,
        instructions: verified.instructions,
        objectiveDigest,
        objectiveText: command.objective ?? null,
        sourceCommit: ports.sourceCommit ?? null,
        fixtureId: ports.fixtureId ?? null,
        fixtureContentHash: ports.fixtureContentHash ?? null,
        permittedOrigins: [...chosen.permittedOrigins],
      });
      const reserved = await gateCall(prompt, 'classification');
      if (reserved !== 'ok') {
        await commitTerminal(db, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          status: 'failed',
          completedAt: now(),
          durationMs: now().getTime() - startedAt.getTime(),
          outcomeKind: reserved === 'prompt_bound' ? 'policy_rejection' : 'budget_breach',
          verificationReference: null,
          errorClass: reserved,
          stepCount: 0,
        });
        return present(created.record.id, true, {
          verificationReference: null,
          outcomeKind: reserved === 'prompt_bound' ? 'policy_rejection' : 'budget_breach',
        });
      }
      let raw: unknown;
      const startedCall = Date.now();
      const current = sequence;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutMs = providerTimeoutMs(
          (capability ?? chosen).budget.maxDurationMs - (now().getTime() - startedAt.getTime()),
        );
        const result = await Promise.race([
          planner(prompt),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('provider_timeout')), timeoutMs);
          }),
        ]);
        noteClass('classification');
        sequence += 1;
        raw = result.action;
        lastModel = result.model;
        const usage = result.usage;
        await (
          await loadCoreIndex()
        ).settleCoreSpend(db, {
          organizationId: command.organizationId,
          executionId: execution.id,
          callSequence: current,
          usage:
            usage && priced
              ? {
                  inputTokens: usage.inputTokens,
                  outputTokens: usage.outputTokens,
                  calculatedUsd: calculatedCostUsd({
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    price: priced.price,
                  }),
                  pricingVersion: priced.pricingVersion,
                  source: usage.source ?? 'estimated',
                }
              : null,
        });
        await recordCall({
          callSequence: current,
          callClass: 'classification',
          prompt,
          latencyMs: Date.now() - startedCall,
          model: result.model,
          usage,
        });
      } catch {
        noteClass('classification');
        sequence += 1;
        await (
          await loadCoreIndex()
        ).settleCoreSpend(db, {
          organizationId: command.organizationId,
          executionId: execution.id,
          callSequence: current,
          usage: null,
        });
        await recordCall({
          callSequence: current,
          callClass: 'classification',
          prompt,
          latencyMs: Date.now() - startedCall,
          model: null,
          usage: null,
        });
        await commitTerminal(db, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          status: 'outcome_uncertain',
          completedAt: now(),
          durationMs: now().getTime() - startedAt.getTime(),
          outcomeKind: 'outcome_uncertain',
          verificationReference: null,
          errorClass: 'provider_uncertain',
          stepCount: 0,
        });
        return present(created.record.id, true, {
          verificationReference: null,
          outcomeKind: 'outcome_uncertain',
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
      const classified = validateClassification(registry, raw);
      if (classified.outcome !== 'selected') {
        await commitTerminal(db, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          status: 'failed',
          completedAt: now(),
          durationMs: now().getTime() - startedAt.getTime(),
          outcomeKind: 'clarification',
          verificationReference: null,
          errorClass: 'clarification',
          stepCount: 0,
        });
        return present(created.record.id, true, {
          verificationReference: null,
          outcomeKind: 'clarification',
        });
      }
      capability = classified.capability;
    }

    const active = capability ?? chosen;
    if (!active.enabled) {
      await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status: 'failed',
        completedAt: now(),
        durationMs: now().getTime() - startedAt.getTime(),
        outcomeKind: 'entitlement_denied',
        verificationReference: null,
        errorClass: 'entitlement_denied',
        stepCount: 0,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: 'entitlement_denied',
      });
    }
    if (active.kind !== 'ai') {
      await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status: 'failed',
        completedAt: now(),
        durationMs: now().getTime() - startedAt.getTime(),
        outcomeKind: 'unsupported-capability',
        verificationReference: null,
        errorClass: 'unsupported-capability',
        stepCount: 0,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: 'unsupported-capability',
      });
    }
    const fixtureSession = ports[FIXTURE_SESSION] === true && Boolean(ports.sessionFor);
    if (!command.targetUrl || !ports.planner) {
      await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status: 'failed',
        completedAt: now(),
        durationMs: now().getTime() - startedAt.getTime(),
        outcomeKind: 'planner_unconfigured',
        verificationReference: null,
        errorClass: 'planner_unconfigured',
        stepCount: 0,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: 'planner_unconfigured',
      });
    }
    if (!ports.productBrowser && !fixtureSession) {
      await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status: 'failed',
        completedAt: now(),
        durationMs: now().getTime() - startedAt.getTime(),
        outcomeKind: 'confinement_unconfigured',
        verificationReference: null,
        errorClass: 'confinement_unconfigured',
        stepCount: 0,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: 'confinement_unconfigured',
      });
    }

    const origin = new URL(command.targetUrl).origin;
    const policy = checkDelegationPolicy({
      capability: active,
      targetUrl: command.targetUrl,
      projected: {
        steps: 1,
        aiTokens: 0,
        durationMs: 0,
        retries: 0,
        estimatedCostUsd: 0,
      },
      coreEnabled: true,
      exactOrigin: origin,
    });
    if (policy.outcome === 'refused') {
      await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status: 'failed',
        completedAt: now(),
        durationMs: now().getTime() - startedAt.getTime(),
        outcomeKind: policy.failure,
        verificationReference: null,
        errorClass: policy.failure,
        stepCount: 0,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: policy.failure,
      });
    }

    let session: BrowserSession;
    if (ports.productBrowser) {
      const start = assessTrustedStart(ports.fixtureId ?? null, command.targetUrl);
      if (!start.ok) {
        const failure = start.reason === 'origin' ? 'confinement_invalid' : 'policy_rejection';
        const errorClass = start.reason === 'origin' ? 'confinement_invalid' : 'untrusted_start';
        if (start.reason === 'untrusted_start') {
          const refusalKey = randomBytes(32);
          let listed = false;
          try {
            const target = new URL(command.targetUrl);
            const canonical = requestCanonical({
              origin: target.origin,
              method: 'GET',
              path: target.pathname,
              query: target.search.startsWith('?') ? target.search.slice(1) : '',
              bodyHash: sha256Hex(''),
            });
            const ref = refusalReference(refusalKey, canonical);
            await (
              await loadCoreIndex()
            ).createCoreAuditEvent(db, {
              organizationId: command.organizationId,
              actorKind: 'system',
              ownerId: command.actorId,
              action: 'confinement_blocked',
              outcome: 'refused',
              requestId: created.record.id,
              executionId: execution.id,
              correlationId,
              note: `layer=start reason=untrusted_start resource=document method=GET ref=${ref}`,
            });
            listed = true;
          } catch {
            listed = false;
          } finally {
            refusalKey.fill(0);
          }
          if (!listed) {
            await commitTerminal(db, {
              organizationId: command.organizationId,
              requestId: created.record.id,
              executionId: execution.id,
              status: 'outcome_uncertain',
              completedAt: now(),
              durationMs: now().getTime() - startedAt.getTime(),
              outcomeKind: 'outcome_uncertain',
              verificationReference: null,
              errorClass: 'audit_unavailable',
              stepCount: 0,
            });
            return present(created.record.id, true, {
              verificationReference: null,
              outcomeKind: 'outcome_uncertain',
            });
          }
        }
        await commitTerminal(db, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          status: 'failed',
          completedAt: now(),
          durationMs: now().getTime() - startedAt.getTime(),
          outcomeKind: failure,
          verificationReference: null,
          errorClass,
          stepCount: 0,
        });
        return present(created.record.id, true, {
          verificationReference: null,
          outcomeKind: failure,
        });
      }
    }
    try {
      session = ports.productBrowser
        ? await openProductExecutionSession({
            targetUrl: command.targetUrl,
            browser: ports.productBrowser,
            fixtureId: ports.fixtureId ?? null,
            actionTimeoutMs: Math.min(
              BROWSER_ACTION_TIMEOUT_MS,
              Math.max(1, active.budget.maxDurationMs),
            ),
          })
        : await Promise.resolve(ports.sessionFor!(command.targetUrl));
      if (ports.productBrowser) {
        const product = session as ConfinedSession;
        product.setAuditor(async (event) => {
          const note =
            event.kind === 'listed'
              ? `entry=${event.entryId}`
              : `layer=${event.layer} reason=${event.reason} resource=${event.resource} method=${event.methodClass} ref=${event.ref}`;
          await (
            await loadCoreIndex()
          ).createCoreAuditEvent(db, {
            organizationId: command.organizationId,
            actorKind: 'system',
            ownerId: command.actorId,
            action: event.kind === 'listed' ? 'request_observed' : 'confinement_blocked',
            outcome: event.kind === 'listed' ? 'recorded' : 'refused',
            requestId: created.record.id,
            executionId: execution.id,
            correlationId,
            note,
          });
        });
        await product.flushAudits?.();
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'untrusted_start') {
        await commitTerminal(db, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          status: 'failed',
          completedAt: now(),
          durationMs: now().getTime() - startedAt.getTime(),
          outcomeKind: 'policy_rejection',
          verificationReference: null,
          errorClass: 'untrusted_start',
          stepCount: 0,
        });
        return present(created.record.id, true, {
          verificationReference: null,
          outcomeKind: 'policy_rejection',
        });
      }
      if (error instanceof UnattributedEffect && error.auditFailed) {
        await commitTerminal(db, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          status: 'outcome_uncertain',
          completedAt: now(),
          durationMs: now().getTime() - startedAt.getTime(),
          outcomeKind: 'outcome_uncertain',
          verificationReference: null,
          errorClass: 'audit_unavailable',
          stepCount: 0,
        });
        return present(created.record.id, true, {
          verificationReference: null,
          outcomeKind: 'outcome_uncertain',
        });
      }
      if (!(error instanceof Error) || error.message !== 'origin') throw error;
      await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status: 'failed',
        completedAt: now(),
        durationMs: now().getTime() - startedAt.getTime(),
        outcomeKind: 'confinement_invalid',
        verificationReference: null,
        errorClass: 'confinement_invalid',
        stepCount: 0,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: 'confinement_invalid',
      });
    }
    browserSession = session;
    let providerTimeMs = 0;
    const perms = permissionsHash(
      {
        capabilityId: active.id,
        capabilityVersion: active.version,
        permittedOrigins: active.permittedOrigins,
        actorId: command.actorId,
        organizationId: command.organizationId,
        enabled: active.enabled,
        tools: active.tools,
        budget: active.budget,
      },
      sha256Hex,
    );
    const loop = await runBrowserLoop({
      session,
      budget: active.budget.maxSteps > 0 ? active.budget : AI_BROWSER_BUDGET,
      startedMs: startedAt.getTime(),
      now: () => now().getTime(),
      permissionsHash: perms,
      payloadHash: sha256Hex,
      preparePrompt: (observation) =>
        assemblePlannerPrompt({
          purpose: 'plan',
          capabilityId: active.id,
          capabilityVersion: active.version,
          instructions: verified.instructions,
          objectiveDigest,
          objectiveText: command.objective ?? null,
          sourceCommit: ports.sourceCommit ?? null,
          fixtureId: ports.fixtureId ?? null,
          fixtureContentHash: ports.fixtureContentHash ?? null,
          permittedOrigins: [...active.permittedOrigins],
          observation: {
            path: observation.path,
            untrustedText: observation.untrustedText,
            elements: observation.elements,
          },
        }),
      reserve: async (prompt, meta) => gateCall(prompt, meta?.callClass ?? 'planning'),
      plan: async (prompt) => {
        lastPrompt = prompt;
        lastStarted = Date.now();
        const timeoutMs = providerTimeoutMs(
          active.budget.maxDurationMs - (now().getTime() - startedAt.getTime()),
        );
        const providerStarted = Date.now();
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const abort = () => controller.abort();
        const planned = planner!(prompt, controller.signal).then((value) => {
          if (controller.signal.aborted) throw new Error('provider_timeout');
          return value;
        });
        void planned.catch(() => undefined);
        try {
          const result = await Promise.race([
            planned,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                abort();
                reject(new Error('provider_timeout'));
              }, timeoutMs);
            }),
          ]);
          if (controller.signal.aborted) throw new Error('provider_timeout');
          noteClass(lastClass);
          sequence += 1;
          lastModel = result.model;
          return result;
        } catch (error) {
          providerTimeMs = Math.max(providerTimeMs, Date.now() - providerStarted);
          noteClass(lastClass);
          sequence += 1;
          lastModel = null;
          throw error;
        } finally {
          if (timer) clearTimeout(timer);
        }
      },
      settle: async (usage) => {
        const settledSequence = sequence - 1;
        const settled =
          usage && priced
            ? {
                inputTokens: usage.inputTokens,
                outputTokens: usage.outputTokens,
                calculatedUsd: calculatedCostUsd({
                  inputTokens: usage.inputTokens,
                  outputTokens: usage.outputTokens,
                  price: priced.price,
                }),
                pricingVersion: priced.pricingVersion,
                source: usage.source ?? ('estimated' as const),
              }
            : null;
        await (
          await loadCoreIndex()
        ).settleCoreSpend(db, {
          organizationId: command.organizationId,
          executionId: execution.id,
          callSequence: settledSequence,
          usage: settled,
        });
        await recordCall({
          callSequence: settledSequence,
          callClass: lastClass,
          prompt: lastPrompt,
          latencyMs: Math.max(0, Date.now() - lastStarted),
          model: lastModel,
          usage: settled
            ? {
                inputTokens: settled.inputTokens,
                outputTokens: settled.outputTokens,
                source: settled.source,
              }
            : null,
        });
      },
      isCancelled: async () => {
        const request = await (
          await loadCoreIndex()
        ).getCoreRequest(db, command.organizationId, created.record.id);
        return request.status === 'cancelled';
      },
    });
    const needsReadBack = loop.kind !== 'pause' && loop.kind !== 'stop';
    const verificationText = needsReadBack ? (await session.observe()).verificationText : null;
    if (loop.kind === 'pause') {
      session.markHold?.();
      await holdApprovalSession(
        execution.id,
        session,
        now().getTime() + (ports.approvalTtlMs ?? DEFAULT_APPROVAL_TTL_MS),
      );
      sessionHeld = true;
    } else {
      await session.close();
      browserSession = undefined;
    }
    await writeSteps(db, {
      organizationId: command.organizationId,
      actorId: command.actorId,
      requestId: created.record.id,
      executionId: execution.id,
      steps: loop.stepsLog,
      correlationId,
    });

    if (loop.kind === 'pause') {
      const hash = actionHash(
        {
          organizationId: command.organizationId,
          actorId: command.actorId,
          requestId: created.record.id,
          executionId: execution.id,
          stepIndex: loop.steps,
          capabilityId: active.id,
          capabilityVersion: active.version,
          effect: loop.effect,
          permissionsHash: perms,
        },
        sha256Hex,
      );
      const approval = await db.$transaction(async (tx) => {
        const index = await loadCoreIndex();
        const createdApproval = await index.createCoreApproval(tx, {
          organizationId: command.organizationId,
          requestId: created.record.id,
          executionId: execution.id,
          stepIndex: loop.steps,
          actorId: command.actorId,
          actionHash: hash,
          permissionsHash: perms,
          actionType: loop.effect.actionType,
          targetOrigin: loop.effect.origin,
          targetPath: loop.effect.path,
          selector: loop.effect.selector,
          elementIdentity: loop.effect.elementIdentity,
          accessibleName: loop.effect.accessibleName,
          formAction: loop.effect.formAction,
          formMethod: loop.effect.formMethod,
          payloadHash: loop.effect.payloadHash,
          summary: approvalSummary(loop.effect),
          expiresAt: new Date(now().getTime() + (ports.approvalTtlMs ?? DEFAULT_APPROVAL_TTL_MS)),
        });
        await index.finishCoreExecution(tx, {
          organizationId: command.organizationId,
          executionId: execution.id,
          status: 'awaiting_approval',
          completedAt: now(),
          durationMs: loop.durationMs,
          outcomeKind: 'awaiting_approval',
          verificationReference: null,
          errorClass: null,
          stepCount: loop.steps,
          attempt: 1,
          isRetry: false,
        });
        const marked = await index.markCoreRequestStatus(
          tx,
          command.organizationId,
          created.record.id,
          'awaiting_approval',
          { onlyIfCurrentStatusIn: ['running'] },
        );
        if (marked.status !== 'awaiting_approval') {
          throw new Error('approval pause lost the request');
        }
        return createdApproval;
      });
      const presented = await present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: 'awaiting_approval',
      });
      return {
        ...presented,
        pendingApproval: {
          approvalId: approval.id,
          summary: approval.summary,
          expiresAt: approval.expiresAt.toISOString(),
          actionHash: approval.actionHash,
        },
      };
    }

    if (loop.kind === 'stop') {
      const activeMs = Math.max(loop.durationMs, providerTimeMs);
      const unresolved = activeTimeUnresolved({
        activeMs,
        maxDurationMs: active.budget.maxDurationMs,
      });
      const status: CoreStatus = unresolved
        ? 'outcome_uncertain'
        : loop.outcomeKind === 'cancelled' || loop.errorClass === 'cancelled'
          ? 'cancelled'
          : loop.outcomeKind === 'outcome_uncertain'
            ? 'outcome_uncertain'
            : 'failed';
      const committed = await commitTerminal(db, {
        organizationId: command.organizationId,
        requestId: created.record.id,
        executionId: execution.id,
        status,
        completedAt: now(),
        durationMs: activeMs,
        outcomeKind: unresolved ? 'outcome_uncertain' : loop.outcomeKind,
        verificationReference: null,
        errorClass: unresolved ? 'budget_duration' : loop.errorClass,
        stepCount: loop.steps,
        usageRows: buildUsageRows({
          requestId: command.idempotencyKey,
          capabilityId: command.capabilityId ?? 'synthetic-ai-browse',
          capabilityVersion: '1',
          organizationId: command.organizationId,
          actorId: command.actorId,
          durationMs: activeMs,
          steps: loop.steps,
        }),
      });
      const cancelWon = committed.marked.status === 'cancelled' && status !== 'cancelled';
      await (
        await loadCoreIndex()
      ).createCoreAuditEvent(db, {
        organizationId: command.organizationId,
        actorKind: 'system',
        ownerId: command.actorId,
        action:
          loop.outcomeKind === 'injection_suspected' ? 'injection_suspected' : 'execution_finished',
        outcome: status,
        requestId: created.record.id,
        executionId: execution.id,
        correlationId,
        note: cancelWon
          ? `Cancel requested; execution stopped with ${loop.outcomeKind}. External action unknown.`
          : loop.externalAction === 'unknown'
            ? `Execution stopped with ${loop.outcomeKind}. External action unknown.`
            : `Execution stopped with ${loop.outcomeKind}.`,
      });
      return present(created.record.id, true, {
        verificationReference: null,
        outcomeKind: loop.outcomeKind,
      });
    }

    const readBackDigest = verificationText ? sha256Hex(verificationText) : null;
    const judgment = judgeVerification(
      {
        stopped: false,
        outcomeKind: null,
        claimDigest: sha256Hex(loop.claim),
        errorClass: null,
        steps: loop.steps,
        attempt: 1,
        isRetry: false,
        durationMs: loop.durationMs,
        stopReason: null,
      },
      readBackDigest
        ? {
            readBackDigest,
            verificationReference: readBackDigest,
            steps: 1,
            durationMs: 0,
            outcomeKind: null,
            errorClass: null,
            stopReason: null,
          }
        : null,
    );
    await commitTerminal(db, {
      organizationId: command.organizationId,
      requestId: created.record.id,
      executionId: execution.id,
      status: judgment.coreStatus,
      completedAt: now(),
      durationMs: judgment.durationMs,
      outcomeKind: judgment.outcomeKind ?? judgment.coreStatus,
      verificationReference: judgment.verificationReference,
      errorClass: judgment.errorClass,
      stepCount: judgment.steps,
      usageRows: buildUsageRows({
        requestId: command.idempotencyKey,
        capabilityId: command.capabilityId ?? 'synthetic-ai-browse',
        capabilityVersion: '1',
        organizationId: command.organizationId,
        actorId: command.actorId,
        durationMs: judgment.durationMs,
        steps: judgment.steps,
      }),
    });
    return present(created.record.id, true, {
      verificationReference: judgment.verificationReference,
      outcomeKind: judgment.outcomeKind,
    });
  } catch (error) {
    if (sessionHeld && executionId) await dropHeldApprovalSession(executionId);
    else await browserSession?.close().catch(() => undefined);
    sessionHeld = false;
    browserSession = undefined;
    await settleObjectiveFailure(db, command, created.record.id, executionId, correlationId);
    throw error;
  }
}

function SYNTHETIC_FALLBACK(registry: readonly AgentCapability[]): AgentCapability {
  const found = registry.find((entry) => entry.id === 'synthetic-ai-browse');
  if (!found) {
    throw new Error('synthetic-ai-browse is not registered.');
  }
  return found;
}

function instructionTexts(capability: AgentCapability): {
  ids: Array<'PS-R' | 'CA-0' | 'synthetic-ai-browse' | 'synthetic-page-read' | 'report' | 'cancel'>;
  texts: Record<string, string | null>;
} {
  const ids = requiredInstructionIds(capability).filter(
    (
      id,
    ): id is
      'PS-R' | 'CA-0' | 'synthetic-ai-browse' | 'synthetic-page-read' | 'report' | 'cancel' =>
      id === 'PS-R' ||
      id === 'CA-0' ||
      id === 'synthetic-ai-browse' ||
      id === 'synthetic-page-read' ||
      id === 'report' ||
      id === 'cancel',
  );
  if (usesBrowser(capability.tools) && !ids.includes('PS-R')) ids.push('PS-R');
  const texts: Record<string, string | null> = {};
  for (const id of ids) texts[id] = loadInstructionText(id);
  return { ids, texts };
}

async function commitTerminal(
  db: DbClient,
  input: {
    organizationId: string;
    requestId: string;
    executionId: string;
    status: CoreStatus;
    completedAt: Date;
    durationMs: number;
    outcomeKind: string;
    verificationReference: string | null;
    errorClass: string | null;
    stepCount: number;
    usageRows?: ReturnType<typeof buildUsageRows>;
  },
) {
  const index = await loadCoreIndex();
  return db.$transaction(async (tx) => {
    const marked = await index.markCoreRequestStatus(
      tx,
      input.organizationId,
      input.requestId,
      input.status,
      { onlyIfCurrentStatusIn: ['running', 'awaiting_approval'] },
    );
    const aligned = marked.status === input.status;
    const finished = await index.finishCoreExecution(tx, {
      organizationId: input.organizationId,
      executionId: input.executionId,
      status: aligned ? input.status : 'outcome_uncertain',
      completedAt: input.completedAt,
      durationMs: input.durationMs,
      outcomeKind: aligned ? input.outcomeKind : 'outcome_uncertain',
      verificationReference: aligned ? input.verificationReference : null,
      errorClass: aligned ? input.errorClass : 'cancelled_during_continuation',
      stepCount: input.stepCount,
      attempt: 1,
      isRetry: false,
    });
    if (aligned && input.usageRows && input.usageRows.length > 0) {
      await index.createCoreUsageRecords(
        tx,
        input.usageRows.map((row) => ({
          executionId: input.executionId,
          organizationId: row.organizationId,
          kind: row.kind,
          quantity: row.quantity,
          unit: row.unit,
          costAmount: row.costAmount,
          currency: row.currency,
          pricingVersion: row.pricingVersion,
          measurementClass: row.measurementClass,
        })),
      );
    }
    return { finished, marked };
  });
}

async function settleObjectiveFailure(
  db: DbClient,
  command: ObjectiveTurnCommand,
  requestId: string,
  executionId: string | null,
  correlationId: string | null,
) {
  try {
    const settled = await db.$transaction(async (tx) => {
      const index = await loadCoreIndex();
      const marked = await index.markCoreRequestStatus(
        tx,
        command.organizationId,
        requestId,
        'outcome_uncertain',
        { onlyIfCurrentStatus: 'running' },
      );
      if (executionId && marked.status === 'outcome_uncertain') {
        await index.finishCoreExecution(tx, {
          organizationId: command.organizationId,
          executionId,
          status: 'outcome_uncertain',
          completedAt: new Date(),
          durationMs: 0,
          outcomeKind: 'outcome_uncertain',
          verificationReference: null,
          errorClass: 'interrupted',
          stepCount: 0,
          attempt: 1,
          isRetry: false,
        });
      }
      return marked;
    });
    if (settled.status !== 'outcome_uncertain') return;
    await (
      await loadCoreIndex()
    ).createCoreAuditEvent(db, {
      organizationId: command.organizationId,
      actorKind: 'system',
      ownerId: command.actorId,
      action: 'execution_interrupted',
      outcome: 'outcome_uncertain',
      requestId,
      executionId,
      correlationId,
      note: executionId
        ? 'The run ended with an unexpected error before its outcome was recorded. The outcome is uncertain. External action unknown.'
        : 'The run ended with an unexpected error before its outcome was recorded. The outcome is uncertain.',
    });
  } catch (recoveryError) {
    logOperationalFailure(recoveryError, {
      operation: 'core.ai.interrupted_run_recovery',
      force: true,
    });
  }
}

async function refuse<T extends { requestId: string; status: CoreStatus }>(
  db: DbClient,
  command: ObjectiveTurnCommand,
  failure: string,
  present: Present<T>,
  correlationId: string | null,
): Promise<T> {
  const created = await (
    await loadCoreIndex()
  ).createCoreRequest(db, {
    organizationId: command.organizationId,
    actorId: command.actorId,
    source: 'owner',
    derivedDescription: `selection ${failure}; objective ${sha256Hex(command.objective ?? '')}`,
    workflowId: command.capabilityId ?? 'unresolved',
    workflowVersion: '1',
    idempotencyKey: command.idempotencyKey,
    parentId: command.parentRequestId ?? null,
    correlationId,
  });
  if (!created.created) return present(created.record.id, false, null);
  const startedAt = new Date();
  const index = await loadCoreIndex();
  const execution = await db.$transaction(async (tx) => {
    await index.markCoreRequestStatus(tx, command.organizationId, created.record.id, 'running');
    const row = await index.createCoreExecution(tx, {
      requestId: created.record.id,
      organizationId: command.organizationId,
      method: 'browser-ai',
      engine: 'none',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt,
    });
    await index.finishCoreExecution(tx, {
      organizationId: command.organizationId,
      executionId: row.id,
      status: 'failed',
      completedAt: startedAt,
      durationMs: 0,
      outcomeKind: failure,
      verificationReference: null,
      errorClass: failure,
      stepCount: 0,
      attempt: 1,
      isRetry: false,
    });
    await index.markCoreRequestStatus(tx, command.organizationId, created.record.id, 'failed', {
      onlyIfCurrentStatusIn: ['running'],
    });
    return row;
  });
  await index.createCoreAuditEvent(db, {
    organizationId: command.organizationId,
    actorKind: 'system',
    ownerId: command.actorId,
    action: 'execution_finished',
    outcome: 'failed',
    requestId: created.record.id,
    executionId: execution.id,
    correlationId,
    note: `Selection refused before a model call: ${failure}. No browser was launched.`,
  });
  return present(created.record.id, true, { verificationReference: null, outcomeKind: failure });
}

export async function confirmAndContinue(input: {
  db: DbClient;
  organizationId: string;
  actorId: string;
  approvalId: string;
  actionHash: string;
  ports: ObjectiveTurnPorts;
  now?: () => Date;
}): Promise<
  { outcome: 'conflict' } | { outcome: 'continued'; requestId: string; outcomeKind: string }
> {
  const now = input.now ?? (() => new Date());
  const preview = await (
    await loadCoreIndex()
  )
    .getCoreApproval(input.db, input.organizationId, input.approvalId)
    .catch(() => null);
  if (preview && preview.decision === 'pending' && preview.expiresAt.getTime() <= now().getTime()) {
    await dropHeldApprovalSession(preview.executionId);
    const prior = await (
      await loadCoreIndex()
    ).getCoreExecutionForRequest(input.db, input.organizationId, preview.requestId);
    await commitTerminal(input.db, {
      organizationId: input.organizationId,
      requestId: preview.requestId,
      executionId: preview.executionId,
      status: 'failed',
      completedAt: now(),
      durationMs: prior?.durationMs ?? 0,
      outcomeKind: 'approval_expired',
      verificationReference: null,
      errorClass: 'approval_expired',
      stepCount: preview.stepIndex,
    });
    return {
      outcome: 'continued',
      requestId: preview.requestId,
      outcomeKind: 'approval_expired',
    };
  }
  const lease = leaseId();
  const consumed = await (
    await loadCoreIndex()
  ).consumeCoreApproval(input.db, {
    organizationId: input.organizationId,
    approvalId: input.approvalId,
    actorId: input.actorId,
    actionHash: input.actionHash,
    now: now(),
    leaseId: lease,
  });
  if (consumed.outcome !== 'consumed') return { outcome: 'conflict' };
  try {
    await (
      await loadCoreIndex()
    ).createCoreAuditEvent(input.db, {
      organizationId: input.organizationId,
      actorKind: 'owner',
      ownerId: input.actorId,
      action: 'approval_consumed',
      outcome: 'recorded',
      requestId: consumed.requestId,
      executionId: consumed.executionId,
      correlationId: null,
      note: 'Approval consumed once. Continuation has not acted yet.',
    });
  } catch (auditError) {
    logOperationalFailure(auditError, {
      operation: 'core.ai.approval_consumed_audit',
      force: true,
    });
  }
  const approval = await (
    await loadCoreIndex()
  )
    .getCoreApproval(input.db, input.organizationId, input.approvalId)
    .catch(() => null);
  if (!approval) {
    return {
      outcome: 'continued',
      requestId: consumed.requestId,
      outcomeKind: 'outcome_uncertain',
    };
  }
  const effect: MaterialEffect = {
    actionType: approval.actionType,
    origin: approval.targetOrigin,
    path: approval.targetPath,
    selector: approval.selector ?? '',
    elementIdentity: approval.elementIdentity ?? '',
    accessibleName: approval.accessibleName ?? '',
    formAction: approval.formAction,
    formMethod: approval.formMethod,
    payloadHash: approval.payloadHash,
  };
  let request!: { status: string; workflowId: string };
  let session: BrowserSession | undefined;
  try {
    request = await (
      await loadCoreIndex()
    ).getCoreRequest(input.db, input.organizationId, consumed.requestId);
    if (request.status === 'cancelled') {
      await commitTerminal(input.db, {
        organizationId: input.organizationId,
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        status: 'outcome_uncertain',
        completedAt: now(),
        durationMs: 0,
        outcomeKind: 'outcome_uncertain',
        verificationReference: null,
        errorClass: 'cancelled_during_continuation',
        stepCount: approval.stepIndex,
      });
      await (
        await loadCoreIndex()
      ).createCoreAuditEvent(input.db, {
        organizationId: input.organizationId,
        actorKind: 'system',
        ownerId: input.actorId,
        action: 'approval_continuation',
        outcome: 'outcome_uncertain',
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        correlationId: null,
        note: 'Cancel landed after the approval was consumed. External action unknown.',
      });
      return {
        outcome: 'continued',
        requestId: consumed.requestId,
        outcomeKind: 'outcome_uncertain',
      };
    }
    const held = await takeHeldApprovalSession(consumed.executionId, now().getTime());
    if (held === 'missing' || held === 'expired') {
      await commitTerminal(input.db, {
        organizationId: input.organizationId,
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        status: 'outcome_uncertain',
        completedAt: now(),
        durationMs: 0,
        outcomeKind: held === 'expired' ? 'approval_expired' : 'outcome_uncertain',
        verificationReference: null,
        errorClass: held === 'expired' ? 'approval_expired' : 'session_lost',
        stepCount: approval.stepIndex,
      });
      return {
        outcome: 'continued',
        requestId: consumed.requestId,
        outcomeKind: held === 'expired' ? 'approval_expired' : 'outcome_uncertain',
      };
    }
    session = held;
    const observation = await session.observe();
    const liveElement =
      effect.selector === ''
        ? null
        : observation.elements.find((item: PlannerElement) => item.selector === effect.selector);
    const livePayload = materialPayloadHash(observation.formValues ?? [], sha256Hex);
    const productSeal = session.sealFromValues?.(observation.formValues ?? [], livePayload) ?? null;
    const hide = (value: string | null) =>
      value === null ? null : session.conceal ? session.conceal(value) : value;
    const hiddenOrigin = hide(session.origin) ?? session.origin;
    const live: MaterialEffect | null = session.attemptsEffects
      ? session.approvalInvalidated?.() || !productSeal
        ? {
            actionType: effect.actionType,
            origin: hiddenOrigin,
            path: effect.path,
            selector: liveElement?.selector ?? effect.selector,
            elementIdentity: liveElement?.identity ?? effect.elementIdentity,
            accessibleName: liveElement?.accessibleName ?? effect.accessibleName,
            formAction: effect.formAction,
            formMethod: effect.formMethod,
            payloadHash: 'mismatch',
            label: effect.label,
          }
        : liveElement
          ? {
              actionType: effect.actionType,
              origin: hiddenOrigin,
              path: effect.path,
              selector: liveElement.selector,
              elementIdentity: liveElement.identity,
              accessibleName: liveElement.accessibleName,
              formAction: effect.formAction,
              formMethod: effect.formMethod,
              payloadHash: productSeal.sealed,
              label: effect.label,
            }
          : null
      : effect.actionType === 'navigate'
        ? {
            actionType: 'navigate',
            origin: hiddenOrigin,
            path: hide(observation.path) ?? '',
            selector: '',
            elementIdentity: '',
            accessibleName: '',
            formAction: effect.formAction,
            formMethod: 'get',
            payloadHash: livePayload,
          }
        : liveElement
          ? {
              actionType: effect.actionType,
              origin: hiddenOrigin,
              path: hide(observation.path) ?? '',
              selector: liveElement.selector,
              elementIdentity: liveElement.identity,
              accessibleName: liveElement.accessibleName,
              formAction: hide(liveElement.formAction),
              formMethod: normalizeFormMethod(liveElement.formMethod),
              payloadHash: livePayload,
            }
          : null;
    const decision = reconstructionDecision({ replayComplete: true, live, approved: effect });
    const currentPerms = approval.permissionsHash;
    const capability = (input.ports.registry ?? CORE_CAPABILITY_REGISTRY).find(
      (entry) => entry.id === request.workflowId,
    );
    const allowlisted = s2EvaluationOrganizationAllowed(
      input.organizationId,
      input.ports.evaluationAllowlist,
    );
    const recomputed =
      capability && capability.enabled && allowlisted
        ? permissionsHash(
            {
              capabilityId: capability.id,
              capabilityVersion: capability.version,
              permittedOrigins: capability.permittedOrigins,
              actorId: input.actorId,
              organizationId: input.organizationId,
              enabled: capability.enabled,
              tools: capability.tools,
              budget: capability.budget,
            },
            sha256Hex,
          )
        : null;
    const expired = approval.expiresAt.getTime() <= now().getTime();
    const cancelled =
      (
        await (
          await loadCoreIndex()
        ).getCoreRequest(input.db, input.organizationId, consumed.requestId)
      ).status === 'cancelled';
    if (
      decision !== 'proceed' ||
      expired ||
      cancelled ||
      recomputed !== currentPerms ||
      !live ||
      live.payloadHash !== effect.payloadHash
    ) {
      if (decision === 'invalidate' || (live && live.accessibleName !== effect.accessibleName)) {
        await (
          await loadCoreIndex()
        ).invalidateCoreApproval(input.db, {
          organizationId: input.organizationId,
          approvalId: input.approvalId,
          now: now(),
        });
      }
      await commitTerminal(input.db, {
        organizationId: input.organizationId,
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        status: 'outcome_uncertain',
        completedAt: now(),
        durationMs: 0,
        outcomeKind: decision === 'invalidate' ? 'approval_invalidated' : 'outcome_uncertain',
        verificationReference: null,
        errorClass: decision === 'invalidate' ? 'approval_invalidated' : 'reconstruction_uncertain',
        stepCount: approval.stepIndex,
      });
      return {
        outcome: 'continued',
        requestId: consumed.requestId,
        outcomeKind: decision === 'invalidate' ? 'approval_invalidated' : 'outcome_uncertain',
      };
    }
    if (effect.actionType !== 'click') {
      await commitTerminal(input.db, {
        organizationId: input.organizationId,
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        status: 'outcome_uncertain',
        completedAt: now(),
        durationMs: 0,
        outcomeKind: 'outcome_uncertain',
        verificationReference: null,
        errorClass: 'unsupported_consequential_action',
        stepCount: approval.stepIndex,
      });
      return {
        outcome: 'continued',
        requestId: consumed.requestId,
        outcomeKind: 'outcome_uncertain',
      };
    }
    const cancelledBeforeAct =
      (
        await (
          await loadCoreIndex()
        ).getCoreRequest(input.db, input.organizationId, consumed.requestId)
      ).status === 'cancelled';
    if (cancelledBeforeAct) {
      await commitTerminal(input.db, {
        organizationId: input.organizationId,
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        status: 'outcome_uncertain',
        completedAt: now(),
        durationMs: 0,
        outcomeKind: 'outcome_uncertain',
        verificationReference: null,
        errorClass: 'cancelled_during_continuation',
        stepCount: approval.stepIndex,
      });
      return {
        outcome: 'continued',
        requestId: consumed.requestId,
        outcomeKind: 'outcome_uncertain',
      };
    }
    const owned = await (
      await loadCoreIndex()
    ).getCoreExecutionForRequest(input.db, input.organizationId, consumed.requestId);
    const priorActive = owned?.durationMs ?? 0;
    if (priorActive >= (capability?.budget.maxDurationMs ?? 120_000)) {
      await commitTerminal(input.db, {
        organizationId: input.organizationId,
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        status: 'outcome_uncertain',
        completedAt: now(),
        durationMs: priorActive,
        outcomeKind: 'outcome_uncertain',
        verificationReference: null,
        errorClass: 'budget_duration',
        stepCount: approval.stepIndex,
      });
      return {
        outcome: 'continued',
        requestId: consumed.requestId,
        outcomeKind: 'outcome_uncertain',
      };
    }
    if (owned?.continuationOwner !== lease) {
      await commitTerminal(input.db, {
        organizationId: input.organizationId,
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        status: 'outcome_uncertain',
        completedAt: now(),
        durationMs: 0,
        outcomeKind: 'outcome_uncertain',
        verificationReference: null,
        errorClass: 'continuation_owner',
        stepCount: approval.stepIndex,
      });
      return {
        outcome: 'continued',
        requestId: consumed.requestId,
        outcomeKind: 'outcome_uncertain',
      };
    }
    const segmentStart = now().getTime();
    const segmentRealStart = Date.now();
    const remaining = Math.max(0, (capability?.budget.maxDurationMs ?? 120_000) - priorActive);
    const actBudget = Math.min(BROWSER_ACTION_TIMEOUT_MS, remaining);
    let actTimer: ReturnType<typeof setTimeout> | undefined;
    let gateDispatched = false;
    try {
      if (session.dispatchApproved) {
        const sealed = session.sealFromValues?.(observation.formValues ?? [], livePayload) ?? null;
        if (!sealed) {
          await commitTerminal(input.db, {
            organizationId: input.organizationId,
            requestId: consumed.requestId,
            executionId: consumed.executionId,
            status: 'outcome_uncertain',
            completedAt: now(),
            durationMs: 0,
            outcomeKind: 'approval_invalidated',
            verificationReference: null,
            errorClass: 'approval_invalidated',
            stepCount: approval.stepIndex,
          });
          return {
            outcome: 'continued',
            requestId: consumed.requestId,
            outcomeKind: 'approval_invalidated',
          };
        }
        try {
          await (
            await loadCoreIndex()
          ).createCoreAuditEvent(input.db, {
            organizationId: input.organizationId,
            actorKind: 'system',
            ownerId: input.actorId,
            action: 'effect_authorized',
            outcome: 'recorded',
            requestId: consumed.requestId,
            executionId: consumed.executionId,
            correlationId: null,
            note: `entry=${effect.formAction ?? effect.path}`,
          });
        } catch {
          await commitTerminal(input.db, {
            organizationId: input.organizationId,
            requestId: consumed.requestId,
            executionId: consumed.executionId,
            status: 'outcome_uncertain',
            completedAt: now(),
            durationMs: 0,
            outcomeKind: 'outcome_uncertain',
            verificationReference: null,
            errorClass: 'audit_unavailable',
            stepCount: approval.stepIndex,
          });
          return {
            outcome: 'continued',
            requestId: consumed.requestId,
            outcomeKind: 'outcome_uncertain',
          };
        }
        const dispatched = await Promise.race([
          session.dispatchApproved({
            selector: effect.selector,
            entryId: effect.formAction ?? effect.path,
            method: effect.formMethod ?? 'POST',
            requestDigest: sealed.requestDigest,
          }),
          new Promise<never>((_, reject) => {
            actTimer = setTimeout(() => reject(new Error('active_budget')), actBudget);
          }),
        ]);
        gateDispatched = dispatched.dispatched;
        if (gateDispatched) {
          await (
            await loadCoreIndex()
          ).createCoreAuditEvent(input.db, {
            organizationId: input.organizationId,
            actorKind: 'system',
            ownerId: input.actorId,
            action: 'effect_dispatched',
            outcome: 'recorded',
            requestId: consumed.requestId,
            executionId: consumed.executionId,
            correlationId: null,
            note: `entry=${effect.formAction ?? effect.path}`,
          });
        }
        if (!dispatched.dispatched || dispatched.reason !== 'ok' || dispatched.extra > 0) {
          const invalidated =
            !dispatched.dispatched &&
            (dispatched.reason === 'quiescence' ||
              dispatched.reason === 'hit_test' ||
              dispatched.reason === 'suspension' ||
              dispatched.reason === 'mismatch');
          if (invalidated) {
            await (
              await loadCoreIndex()
            ).invalidateCoreApproval(input.db, {
              organizationId: input.organizationId,
              approvalId: input.approvalId,
              now: now(),
            });
          }
          await commitTerminal(input.db, {
            organizationId: input.organizationId,
            requestId: consumed.requestId,
            executionId: consumed.executionId,
            status: 'outcome_uncertain',
            completedAt: now(),
            durationMs: 0,
            outcomeKind: invalidated ? 'approval_invalidated' : 'outcome_uncertain',
            verificationReference: null,
            errorClass: invalidated ? 'approval_invalidated' : 'unattributed',
            stepCount: approval.stepIndex,
          });
          return {
            outcome: 'continued',
            requestId: consumed.requestId,
            outcomeKind: invalidated ? 'approval_invalidated' : 'outcome_uncertain',
          };
        }
      } else {
        await Promise.race([
          session.act({ type: 'click', selector: effect.selector }),
          new Promise<never>((_, reject) => {
            actTimer = setTimeout(() => reject(new Error('active_budget')), actBudget);
          }),
        ]);
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'active_budget') {
        const consumedMs = Math.max(actBudget, Date.now() - segmentRealStart);
        const activeMs = priorActive + consumedMs;
        await commitTerminal(input.db, {
          organizationId: input.organizationId,
          requestId: consumed.requestId,
          executionId: consumed.executionId,
          status: 'outcome_uncertain',
          completedAt: now(),
          durationMs: activeMs,
          outcomeKind: 'outcome_uncertain',
          verificationReference: null,
          errorClass: 'budget_duration',
          stepCount: approval.stepIndex,
        });
        return {
          outcome: 'continued',
          requestId: consumed.requestId,
          outcomeKind: 'outcome_uncertain',
        };
      }
      throw error;
    } finally {
      if (actTimer) clearTimeout(actTimer);
    }
    const continuedActive = priorActive + Math.max(0, now().getTime() - segmentStart);
    const observed = (await session.observe()).verificationText;
    const expected = session.trustedOutcome?.() ?? null;
    const matched = observed !== null && expected !== null && observed === expected;
    const digest = matched ? sha256Hex(observed) : null;
    await commitTerminal(input.db, {
      organizationId: input.organizationId,
      requestId: consumed.requestId,
      executionId: consumed.executionId,
      status: matched ? 'completed' : 'outcome_uncertain',
      completedAt: now(),
      durationMs: continuedActive,
      outcomeKind: matched ? 'verified_read_back' : 'outcome_uncertain',
      verificationReference: digest,
      errorClass: matched ? null : 'verification_uncertain',
      stepCount: approval.stepIndex,
    });
    try {
      await (
        await loadCoreIndex()
      ).createCoreAuditEvent(input.db, {
        organizationId: input.organizationId,
        actorKind: 'owner',
        ownerId: input.actorId,
        action: 'approval_continuation',
        outcome: matched ? 'completed' : 'outcome_uncertain',
        requestId: consumed.requestId,
        executionId: consumed.executionId,
        correlationId: null,
        note: matched
          ? 'Approved click continued and the fixture outcome matched.'
          : 'Approved click ran. Fixture verification did not match. External action unknown.',
      });
    } catch (auditError) {
      logOperationalFailure(auditError, {
        operation: 'core.ai.approval_continuation_audit',
        force: true,
      });
    }
    return {
      outcome: 'continued',
      requestId: consumed.requestId,
      outcomeKind: matched ? 'verified_read_back' : 'outcome_uncertain',
    };
  } catch {
    await commitTerminal(input.db, {
      organizationId: input.organizationId,
      requestId: consumed.requestId,
      executionId: consumed.executionId,
      status: 'outcome_uncertain',
      completedAt: now(),
      durationMs: 0,
      outcomeKind: 'outcome_uncertain',
      verificationReference: null,
      errorClass: 'interrupted_after_approval',
      stepCount: approval.stepIndex,
    });
    return {
      outcome: 'continued',
      requestId: consumed.requestId,
      outcomeKind: 'outcome_uncertain',
    };
  } finally {
    await session?.close();
  }
}

export async function rejectAndStop(input: {
  db: DbClient;
  organizationId: string;
  actorId: string;
  approvalId: string;
  actionHash: string;
  now?: () => Date;
}): Promise<{ outcome: 'conflict' } | { outcome: 'rejected'; requestId: string }> {
  const result = await (
    await loadCoreIndex()
  ).rejectCoreApproval(input.db, {
    organizationId: input.organizationId,
    approvalId: input.approvalId,
    actorId: input.actorId,
    actionHash: input.actionHash,
    now: (input.now ?? (() => new Date()))(),
  });
  if (result.outcome !== 'rejected') return { outcome: 'conflict' };
  await dropHeldApprovalSession(result.executionId);
  await (
    await loadCoreIndex()
  ).createCoreAuditEvent(input.db, {
    organizationId: input.organizationId,
    actorKind: 'owner',
    ownerId: input.actorId,
    action: 'approval_rejected',
    outcome: 'cancelled',
    requestId: result.requestId,
    executionId: result.executionId,
    correlationId: null,
    note: 'Approval rejected. The consequential action was not run.',
  });
  return { outcome: 'rejected', requestId: result.requestId };
}
