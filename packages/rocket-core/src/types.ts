import type { UtcInstant } from './instant.js';

export const PROPERTY_LINKED_TASK_CAPTURE = 'property-linked-task-capture';
export const CAPTURE_PROPERTY_LINKED_TASK = 'capture-property-linked-task';

export const OUTCOME_KINDS = [
  'clarification-required',
  'unsupported-capability',
  'policy-rejection',
  'proposal-prepared',
  'eligible-for-execution',
  'supplied-execution-outcome',
] as const;

type OutcomeKindName = (typeof OUTCOME_KINDS)[number];
type KindExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
type ForbiddenKind =
  'execution-succeeded' | 'verified-execution' | 'committed' | 'approval-success';
type BannedField = 'success' | 'verified' | 'verification' | 'committed' | 'commit';
type KeysOf<T> = T extends unknown ? keyof T : never;

export interface PolicyConfig {
  readonly proposalValidityMs: number;
  readonly conversationIdleMs?: number;
  readonly absoluteLifeMs?: number;
  readonly safetyLimitMs?: number;
}

export interface PropertyCandidate {
  readonly propertyId: string;
  readonly label: string;
}

export interface IntegrityEvidence {
  readonly value: string;
}

export interface MaterialPayload {
  readonly taskDescription: string;
  readonly followUpAt: UtcInstant | null;
}

export interface TaskCaptureProposal {
  readonly proposalId: string;
  readonly version: number;
  readonly organizationId: string;
  readonly actorId: string;
  readonly capability: typeof PROPERTY_LINKED_TASK_CAPTURE;
  readonly actionType: typeof CAPTURE_PROPERTY_LINKED_TASK;
  readonly propertyId: string;
  readonly payload: MaterialPayload;
  readonly expiresAt: UtcInstant;
  readonly integrityEvidence: IntegrityEvidence;
}

export type ClarificationGap =
  | { readonly code: 'missing-task-description' }
  | { readonly code: 'missing-property' }
  | { readonly code: 'ambiguous-property'; readonly candidatePropertyIds: readonly string[] };

export interface ClarificationRequired {
  readonly kind: 'clarification-required';
  readonly gaps: readonly ClarificationGap[];
  readonly requests: readonly string[];
}

export interface UnsupportedCapability {
  readonly kind: 'unsupported-capability';
  readonly capability: string;
}

export type PolicyRejectionCode =
  | 'invalid-now'
  | 'invalid-expiry'
  | 'invalid-input'
  | 'invalid-follow-up'
  | 'expired'
  | 'actor-mismatch'
  | 'organization-mismatch'
  | 'proposal-id-mismatch'
  | 'version-mismatch'
  | 'capability-mismatch'
  | 'action-type-mismatch'
  | 'property-mismatch'
  | 'property-not-authorized'
  | 'integrity-evidence-mismatch'
  | 'payload-mismatch'
  | 'not-pending'
  | 'runtime-mutation';

export interface PolicyRejection {
  readonly kind: 'policy-rejection';
  readonly reasons: readonly PolicyRejectionCode[];
}

export interface ProposalPrepared {
  readonly kind: 'proposal-prepared';
  readonly proposal: TaskCaptureProposal;
}

export interface EligibleForExecution {
  readonly kind: 'eligible-for-execution';
  readonly proposal: TaskCaptureProposal;
}

/** Caller-supplied record. This package does not assess or store it. */
export interface CallerExecutionRecord {
  readonly proposalId: string;
  readonly detail: string;
}

export interface SuppliedExecutionOutcome {
  readonly kind: 'supplied-execution-outcome';
  readonly callerRecord: CallerExecutionRecord;
}

export type Outcome =
  | ClarificationRequired
  | UnsupportedCapability
  | PolicyRejection
  | ProposalPrepared
  | EligibleForExecution
  | SuppliedExecutionOutcome;

type _KindsMatch = KindExact<Outcome['kind'], OutcomeKindName>;
type _NoForbiddenKind = Extract<Outcome['kind'], ForbiddenKind> extends never ? true : never;
type _NoBannedField = Extract<KeysOf<Outcome>, BannedField> extends never ? true : never;

export const outcomeKindCheck: true = true satisfies _KindsMatch &
  _NoForbiddenKind &
  _NoBannedField;

const REJECTION_ORDER: readonly PolicyRejectionCode[] = [
  'invalid-input',
  'invalid-now',
  'invalid-expiry',
  'invalid-follow-up',
  'property-not-authorized',
  'expired',
  'actor-mismatch',
  'organization-mismatch',
  'proposal-id-mismatch',
  'version-mismatch',
  'capability-mismatch',
  'action-type-mismatch',
  'property-mismatch',
  'integrity-evidence-mismatch',
  'payload-mismatch',
  'not-pending',
  'runtime-mutation',
];

export function policyRejection(reasons: readonly PolicyRejectionCode[]): PolicyRejection {
  const unique = new Set(reasons);
  return {
    kind: 'policy-rejection',
    reasons: REJECTION_ORDER.filter((code) => unique.has(code)),
  };
}

export function clarificationRequired(gaps: readonly ClarificationGap[]): ClarificationRequired {
  const ordered = [...gaps].sort((left, right) => left.code.localeCompare(right.code));
  return {
    kind: 'clarification-required',
    gaps: ordered,
    requests: ordered.map(clarificationRequest),
  };
}

function clarificationRequest(gap: ClarificationGap): string {
  switch (gap.code) {
    case 'missing-task-description':
      return 'Provide the task description.';
    case 'missing-property':
      return 'Provide an authorized property id.';
    case 'ambiguous-property':
      return 'Choose one authorized property id.';
    default: {
      const _exhaustive: never = gap;
      return _exhaustive;
    }
  }
}
