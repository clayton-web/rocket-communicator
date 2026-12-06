import {
  CORE_CAPABILITY_REGISTRY,
  toWorkflowDefinition,
  type AgentCapability,
} from './capability.js';
import {
  CORE_INSTRUCTION_CATALOG,
  CURRENT_INSTRUCTION_REVISION,
  assembleContext,
  canonicalize,
  requiredInstructionIds,
  retrieveInstructions,
  type InstructionRecord,
} from './instructions.js';
import { checkDelegationPolicy } from './policy.js';
import { selectCapability } from './selection.js';
import type { BudgetUsage, CoreStatus, ExecutionBudget, ExecutionInput } from './execution.js';
import type { ExecutorObservation } from './execution.js';
import { judgeVerification, type VerifierObservation } from './verifier.js';

export const COORDINATOR_PHASES = [
  'select',
  'assemble',
  'check',
  'delegate',
  'verify',
  'finalize',
] as const;

export type CoordinatorPhase = (typeof COORDINATOR_PHASES)[number];

/** A decision or a proposal. This union cannot say approved, authorized, success, or verified. */
export type CoordinatorDecision = 'proposal' | 'approval_required' | 'refused';

export interface CoordinatorRunFacts {
  readonly steps: number;
  readonly attempt: number;
  readonly isRetry: boolean;
  readonly durationMs: number;
}

export interface CoordinatorResult {
  readonly decision: CoordinatorDecision;
  readonly phases: readonly CoordinatorPhase[];
  readonly capabilityId: string | null;
  readonly capabilityVersion: string | null;
  readonly failure: string | null;
  readonly coreStatus: CoreStatus;
  readonly outcomeKind: string | null;
  readonly errorClass: string | null;
  readonly verificationReference: string | null;
  readonly stopReason: string | null;
  readonly contextDigest: string | null;
  readonly contextCanonical: string | null;
  readonly instructionIds: readonly string[];
  readonly executorInvoked: boolean;
  readonly verifierApplied: boolean;
  readonly run: CoordinatorRunFacts;
}

export interface CoordinatorRequest {
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly targetUrl: string | null;
  readonly coreEnabled: boolean;
  readonly projected: BudgetUsage;
  readonly untrustedText?: string;
  readonly registry?: readonly AgentCapability[];
  readonly catalog?: readonly InstructionRecord[];
  readonly knownCapabilityIds?: readonly string[];
}

export interface CoordinatorPorts {
  readonly digest: (canonicalBody: string) => string;
  readonly execute?: (
    workflow: ReturnType<typeof toWorkflowDefinition>,
    input: ExecutionInput,
    budget: ExecutionBudget,
  ) => Promise<ExecutorObservation>;
  readonly verify?: (input: {
    readonly targetUrl: string;
    readonly budget: ExecutionBudget;
  }) => Promise<VerifierObservation | null>;
}

const EMPTY_RUN: CoordinatorRunFacts = {
  steps: 0,
  attempt: 1,
  isRetry: false,
  durationMs: 0,
};

function finish(input: {
  readonly decision: CoordinatorDecision;
  readonly phases: readonly CoordinatorPhase[];
  readonly capability: AgentCapability | null;
  readonly failure: string | null;
  readonly coreStatus: CoreStatus;
  readonly outcomeKind: string | null;
  readonly errorClass: string | null;
  readonly verificationReference: string | null;
  readonly stopReason: string | null;
  readonly contextDigest: string | null;
  readonly contextCanonical: string | null;
  readonly instructionIds: readonly string[];
  readonly executorInvoked: boolean;
  readonly verifierApplied: boolean;
  readonly run: CoordinatorRunFacts;
}): CoordinatorResult {
  return {
    decision: input.decision,
    phases: input.phases,
    capabilityId: input.capability?.id ?? null,
    capabilityVersion: input.capability?.version ?? null,
    failure: input.failure,
    coreStatus: input.coreStatus,
    outcomeKind: input.outcomeKind,
    errorClass: input.errorClass,
    verificationReference: input.verificationReference,
    stopReason: input.stopReason,
    contextDigest: input.contextDigest,
    contextCanonical: input.contextCanonical,
    instructionIds: input.instructionIds,
    executorInvoked: input.executorInvoked,
    verifierApplied: input.verifierApplied,
    run: input.run,
  };
}

function thrownClass(error: unknown): { outcomeKind: string; errorClass: string } {
  if (error instanceof Error && error.name === 'LoopbackUrlError') {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : 'external_target';
    return {
      outcomeKind: code === 'invalid_url' ? 'invalid_url' : 'external_target',
      errorClass: code,
    };
  }
  const errorClass = error instanceof Error ? error.name : 'execution_error';
  return { outcomeKind: 'execution_error', errorClass };
}

/**
 * In-memory coordinator: select, assemble, check, delegate, verify, finalize.
 * No persisted status is introduced. Run metadata is carried on `run` and omitted
 * from the canonical decision.
 */
export async function coordinate(
  request: CoordinatorRequest,
  ports: CoordinatorPorts,
): Promise<CoordinatorResult> {
  const registry = request.registry ?? CORE_CAPABILITY_REGISTRY;
  const catalog = request.catalog ?? CORE_INSTRUCTION_CATALOG;
  const knownCapabilityIds =
    request.knownCapabilityIds ?? CORE_CAPABILITY_REGISTRY.map((entry) => entry.id);
  const selected = selectCapability(registry, request.capabilityId, request.capabilityVersion);
  if (selected.outcome !== 'selected') {
    return finish({
      decision: 'refused',
      phases: ['select'],
      capability: null,
      failure: selected.failure,
      coreStatus: 'failed',
      outcomeKind: selected.failure,
      errorClass: selected.failure,
      verificationReference: null,
      stopReason: selected.failure,
      contextDigest: null,
      contextCanonical: null,
      instructionIds: [],
      executorInvoked: false,
      verifierApplied: false,
      run: EMPTY_RUN,
    });
  }

  const capability = selected.capability;
  const retrieval = retrieveInstructions({
    capabilityId: capability.id,
    capabilityVersion: capability.version,
    browser: capability.tools.includes('browser-deterministic'),
    catalog,
    knownCapabilityIds,
    requiredIds: requiredInstructionIds(capability),
    digest: ports.digest,
    currentRevision: CURRENT_INSTRUCTION_REVISION,
  });
  if (retrieval.outcome !== 'retrieved') {
    return finish({
      decision: 'refused',
      phases: ['select', 'assemble'],
      capability,
      failure: retrieval.failure,
      coreStatus: 'failed',
      outcomeKind: retrieval.failure,
      errorClass: retrieval.failure,
      verificationReference: null,
      stopReason: retrieval.failure,
      contextDigest: null,
      contextCanonical: null,
      instructionIds: [],
      executorInvoked: false,
      verifierApplied: false,
      run: EMPTY_RUN,
    });
  }

  const contextCanonical = assembleContext({
    capabilityId: capability.id,
    capabilityVersion: capability.version,
    instructions: retrieval.instructions,
  });
  const contextDigest = ports.digest(contextCanonical);
  const policy = checkDelegationPolicy({
    capability,
    targetUrl: request.targetUrl,
    projected: request.projected,
    coreEnabled: request.coreEnabled,
    ...(request.untrustedText === undefined ? {} : { untrustedText: request.untrustedText }),
  });
  if (policy.outcome === 'approval_required') {
    return finish({
      decision: 'approval_required',
      phases: ['select', 'assemble', 'check'],
      capability,
      failure: 'approval_required',
      coreStatus: 'failed',
      outcomeKind: 'approval_required',
      errorClass: 'approval_required',
      verificationReference: null,
      stopReason: 'approval_required',
      contextDigest,
      contextCanonical,
      instructionIds: retrieval.instructions.map((item) => item.id),
      executorInvoked: false,
      verifierApplied: false,
      run: EMPTY_RUN,
    });
  }
  if (policy.outcome === 'refused') {
    const errorClass =
      policy.failure === 'budget_breach' ? `budget_${policy.detail}` : policy.detail;
    return finish({
      decision: 'refused',
      phases: ['select', 'assemble', 'check'],
      capability,
      failure: policy.failure,
      coreStatus: 'failed',
      outcomeKind: policy.failure === 'budget_breach' ? 'budget_breach' : policy.failure,
      errorClass,
      verificationReference: null,
      stopReason: policy.detail,
      contextDigest,
      contextCanonical,
      instructionIds: retrieval.instructions.map((item) => item.id),
      executorInvoked: false,
      verifierApplied: false,
      run: EMPTY_RUN,
    });
  }

  if (!capability.delegates) {
    return finish({
      decision: 'proposal',
      phases: ['select', 'assemble', 'check', 'delegate', 'verify', 'finalize'],
      capability,
      failure: null,
      coreStatus: 'completed',
      outcomeKind: 'recorded',
      errorClass: null,
      verificationReference: null,
      stopReason: null,
      contextDigest,
      contextCanonical,
      instructionIds: retrieval.instructions.map((item) => item.id),
      executorInvoked: false,
      verifierApplied: false,
      run: EMPTY_RUN,
    });
  }

  const workflow = toWorkflowDefinition(capability);
  const input: ExecutionInput = { targetUrl: request.targetUrl ?? '' };
  let observation: ExecutorObservation;
  try {
    if (ports.execute === undefined) {
      return finish({
        decision: 'proposal',
        phases: ['select', 'assemble', 'check', 'delegate', 'verify', 'finalize'],
        capability,
        failure: 'verifier_missing',
        coreStatus: 'outcome_uncertain',
        outcomeKind: 'outcome_uncertain',
        errorClass: 'verifier_missing',
        verificationReference: null,
        stopReason: 'verifier_missing',
        contextDigest,
        contextCanonical,
        instructionIds: retrieval.instructions.map((item) => item.id),
        executorInvoked: false,
        verifierApplied: false,
        run: EMPTY_RUN,
      });
    }
    observation = await ports.execute(workflow, input, capability.budget);
  } catch (error) {
    const mapped = thrownClass(error);
    return finish({
      decision: 'refused',
      phases: ['select', 'assemble', 'check', 'delegate', 'finalize'],
      capability,
      failure: mapped.errorClass,
      coreStatus: 'failed',
      outcomeKind: mapped.outcomeKind,
      errorClass: mapped.errorClass,
      verificationReference: null,
      stopReason: mapped.errorClass,
      contextDigest,
      contextCanonical,
      instructionIds: retrieval.instructions.map((item) => item.id),
      executorInvoked: true,
      verifierApplied: false,
      run: EMPTY_RUN,
    });
  }

  let verifier: VerifierObservation | null = null;
  let verifierApplied = false;
  if (!observation.stopped) {
    try {
      if (ports.verify === undefined || request.targetUrl === null) {
        verifier = null;
      } else {
        verifier = await ports.verify({ targetUrl: request.targetUrl, budget: capability.budget });
        verifierApplied = verifier !== null;
      }
    } catch (error) {
      const mapped = thrownClass(error);
      return finish({
        decision: 'refused',
        phases: ['select', 'assemble', 'check', 'delegate', 'verify', 'finalize'],
        capability,
        failure: mapped.errorClass,
        coreStatus: 'failed',
        outcomeKind: mapped.outcomeKind,
        errorClass: mapped.errorClass,
        verificationReference: null,
        stopReason: mapped.errorClass,
        contextDigest,
        contextCanonical,
        instructionIds: retrieval.instructions.map((item) => item.id),
        executorInvoked: true,
        verifierApplied: false,
        run: {
          steps: observation.steps,
          attempt: observation.attempt,
          isRetry: observation.isRetry,
          durationMs: observation.durationMs,
        },
      });
    }
  }

  const judgment = judgeVerification(observation, observation.stopped ? null : verifier);
  const uncertain = !observation.stopped && verifier === null;
  return finish({
    decision: uncertain ? 'proposal' : judgment.coreStatus === 'failed' ? 'refused' : 'proposal',
    phases: ['select', 'assemble', 'check', 'delegate', 'verify', 'finalize'],
    capability,
    failure: judgment.coreStatus === 'completed' ? null : judgment.errorClass,
    coreStatus: uncertain ? 'outcome_uncertain' : judgment.coreStatus,
    outcomeKind: judgment.outcomeKind,
    errorClass: judgment.errorClass,
    verificationReference: judgment.verificationReference,
    stopReason: judgment.stopReason,
    contextDigest,
    contextCanonical,
    instructionIds: retrieval.instructions.map((item) => item.id),
    executorInvoked: true,
    verifierApplied: observation.stopped ? false : verifierApplied,
    run: {
      steps: judgment.steps,
      attempt: judgment.attempt,
      isRetry: judgment.isRetry,
      durationMs: judgment.durationMs,
    },
  });
}

/** Canonical decision for the same input and pins. Run metadata is excluded. */
export function canonicalCoordinatorDecision(result: CoordinatorResult): string {
  const { run: _run, ...rest } = result;
  return `${canonicalize(rest)}\n`;
}
