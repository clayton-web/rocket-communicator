import { isExpired, isUtcInstant, parseUtcInstant, type UtcInstant } from './instant.js';
import {
  policyRejection,
  type CallerExecutionRecord,
  type IntegrityEvidence,
  type MaterialPayload,
  type Outcome,
  type PolicyRejectionCode,
  type TaskCaptureProposal,
} from './types.js';

export interface ApprovalPolicyInput {
  readonly now: string;
  readonly actorId: string;
  readonly organizationId: string;
  readonly proposalId: string;
  readonly version: number;
  readonly capability: string;
  readonly actionType: string;
  readonly propertyId: string;
  readonly taskDescription: string;
  readonly followUpAt: string | null;
  readonly integrityEvidence: IntegrityEvidence;
  readonly pending: boolean;
  readonly proposal: TaskCaptureProposal;
}

export function bindApprovalSnapshot(proposal: TaskCaptureProposal): TaskCaptureProposal {
  return freezeProposal(copyProposal(proposal));
}

export function proposalDiffersFromSnapshot(
  snapshot: TaskCaptureProposal,
  proposal: TaskCaptureProposal,
): boolean {
  return !sameProposal(snapshot, proposal);
}

/**
 * Pure policy eligibility. The returned proposal is an independent snapshot.
 * Eligibility is not an execution record.
 */
export function evaluateApprovalPolicy(input: ApprovalPolicyInput): Outcome {
  if (!isRecord(input)) return policyRejection(['invalid-input']);
  const structure = proposalStructureIssue(input.proposal);
  if (structure !== null) return policyRejection([structure]);

  const snapshot = bindApprovalSnapshot(input.proposal);
  const reasons: PolicyRejectionCode[] = [];

  if (!isWellFormedProposal(snapshot)) return policyRejection(['invalid-input']);

  const now = parseUtcInstant(input.now);
  if (!now.ok) return policyRejection(['invalid-now']);
  if (!isUtcInstant(snapshot.expiresAt)) return policyRejection(['invalid-expiry']);
  if (isExpired(now.instant, snapshot.expiresAt)) reasons.push('expired');

  if (input.actorId !== snapshot.actorId) reasons.push('actor-mismatch');
  if (input.organizationId !== snapshot.organizationId) reasons.push('organization-mismatch');
  if (input.proposalId !== snapshot.proposalId) reasons.push('proposal-id-mismatch');
  if (input.version !== snapshot.version) reasons.push('version-mismatch');
  if (input.capability !== snapshot.capability) reasons.push('capability-mismatch');
  if (input.actionType !== snapshot.actionType) reasons.push('action-type-mismatch');
  if (input.propertyId !== snapshot.propertyId) reasons.push('property-mismatch');

  const evidence = input.integrityEvidence;
  if (
    typeof evidence !== 'object' ||
    evidence === null ||
    evidence.value !== snapshot.integrityEvidence.value
  ) {
    reasons.push('integrity-evidence-mismatch');
  }

  const payloadCompared = comparePayload(input.taskDescription, input.followUpAt, snapshot.payload);
  if (payloadCompared === 'invalid-follow-up') reasons.push('invalid-follow-up');
  if (payloadCompared === 'payload-mismatch') reasons.push('payload-mismatch');

  if (input.pending !== true) reasons.push('not-pending');
  if (proposalDiffersFromSnapshot(snapshot, input.proposal)) reasons.push('runtime-mutation');

  if (reasons.length > 0) return policyRejection(reasons);
  return { kind: 'eligible-for-execution', proposal: snapshot };
}

export function acceptSuppliedExecutionOutcome(input: unknown): Outcome {
  const record = readCallerRecord(input);
  if (record === null) return policyRejection(['invalid-input']);
  return {
    kind: 'supplied-execution-outcome',
    callerRecord: { proposalId: record.proposalId, detail: record.detail },
  };
}

function comparePayload(
  taskDescription: string,
  followUpAt: string | null,
  payload: MaterialPayload,
): 'match' | 'payload-mismatch' | 'invalid-follow-up' {
  if (typeof taskDescription !== 'string' || taskDescription !== payload.taskDescription) {
    return 'payload-mismatch';
  }
  if (followUpAt === null || payload.followUpAt === null) {
    return followUpAt === null && payload.followUpAt === null ? 'match' : 'payload-mismatch';
  }
  const parsed = parseUtcInstant(followUpAt);
  if (!parsed.ok) return 'invalid-follow-up';
  return parsed.instant.epochMilliseconds === payload.followUpAt.epochMilliseconds
    ? 'match'
    : 'payload-mismatch';
}

function readCallerRecord(input: unknown): CallerExecutionRecord | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  if (typeof record.proposalId !== 'string' || record.proposalId.trim().length === 0) return null;
  if (typeof record.detail !== 'string') return null;
  return { proposalId: record.proposalId, detail: record.detail };
}

function proposalStructureIssue(value: unknown): 'invalid-input' | 'invalid-expiry' | null {
  if (!isRecord(value)) return 'invalid-input';
  if (
    !isNonEmptyString(value.proposalId) ||
    typeof value.version !== 'number' ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    !isNonEmptyString(value.organizationId) ||
    !isNonEmptyString(value.actorId) ||
    !isNonEmptyString(value.capability) ||
    !isNonEmptyString(value.actionType) ||
    !isNonEmptyString(value.propertyId)
  ) {
    return 'invalid-input';
  }
  const payload = value.payload;
  if (!isRecord(payload)) return 'invalid-input';
  if (typeof payload.taskDescription !== 'string' || !isFollowUpValue(payload.followUpAt)) {
    return 'invalid-input';
  }
  if (!isRecord(value.integrityEvidence) || !isNonEmptyString(value.integrityEvidence.value)) {
    return 'invalid-input';
  }
  if (
    !Object.hasOwn(value, 'expiresAt') ||
    value.expiresAt === null ||
    value.expiresAt === undefined
  ) {
    return 'invalid-input';
  }
  if (!isRecord(value.expiresAt) || !isUtcInstant(value.expiresAt)) return 'invalid-expiry';
  return null;
}

function isFollowUpValue(value: unknown): boolean {
  return value === null || isUtcInstant(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWellFormedProposal(proposal: TaskCaptureProposal): boolean {
  return (
    isNonEmptyString(proposal.proposalId) &&
    Number.isSafeInteger(proposal.version) &&
    proposal.version > 0 &&
    isNonEmptyString(proposal.organizationId) &&
    isNonEmptyString(proposal.actorId) &&
    isNonEmptyString(proposal.capability) &&
    isNonEmptyString(proposal.actionType) &&
    isNonEmptyString(proposal.propertyId) &&
    typeof proposal.payload.taskDescription === 'string' &&
    (proposal.payload.followUpAt === null || isUtcInstant(proposal.payload.followUpAt)) &&
    isNonEmptyString(proposal.integrityEvidence.value)
  );
}

function sameProposal(left: TaskCaptureProposal, right: TaskCaptureProposal): boolean {
  return (
    left.proposalId === right.proposalId &&
    left.version === right.version &&
    left.organizationId === right.organizationId &&
    left.actorId === right.actorId &&
    left.capability === right.capability &&
    left.actionType === right.actionType &&
    left.propertyId === right.propertyId &&
    left.payload.taskDescription === right.payload.taskDescription &&
    sameFollowUp(left.payload.followUpAt, right.payload.followUpAt) &&
    left.expiresAt.epochMilliseconds === right.expiresAt.epochMilliseconds &&
    left.expiresAt.canonical === right.expiresAt.canonical &&
    left.integrityEvidence.value === right.integrityEvidence.value
  );
}

function sameFollowUp(left: UtcInstant | null, right: UtcInstant | null): boolean {
  if (left === null || right === null) return left === null && right === null;
  return left.epochMilliseconds === right.epochMilliseconds && left.canonical === right.canonical;
}

function copyProposal(proposal: TaskCaptureProposal): TaskCaptureProposal {
  const payload = proposal.payload;
  const followUp = payload.followUpAt;
  const expiresAt = proposal.expiresAt;
  const integrityEvidence = proposal.integrityEvidence;
  return {
    proposalId: proposal.proposalId,
    version: proposal.version,
    organizationId: proposal.organizationId,
    actorId: proposal.actorId,
    capability: proposal.capability,
    actionType: proposal.actionType,
    propertyId: proposal.propertyId,
    payload: {
      taskDescription: payload.taskDescription,
      followUpAt:
        followUp === null
          ? null
          : {
              epochMilliseconds: followUp.epochMilliseconds,
              canonical: followUp.canonical,
            },
    },
    expiresAt: {
      epochMilliseconds: expiresAt.epochMilliseconds,
      canonical: expiresAt.canonical,
    },
    integrityEvidence: { value: integrityEvidence.value },
  };
}

function freezeProposal(proposal: TaskCaptureProposal): TaskCaptureProposal {
  const followUp = proposal.payload.followUpAt;
  return Object.freeze({
    ...proposal,
    payload: Object.freeze({
      taskDescription: proposal.payload.taskDescription,
      followUpAt: followUp === null ? null : Object.freeze({ ...followUp }),
    }),
    expiresAt: Object.freeze({ ...proposal.expiresAt }),
    integrityEvidence: Object.freeze({ ...proposal.integrityEvidence }),
  });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
