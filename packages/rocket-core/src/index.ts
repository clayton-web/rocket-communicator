export {
  PROPERTY_LINKED_TASK_CAPTURE,
  CAPTURE_PROPERTY_LINKED_TASK,
  OUTCOME_KINDS,
  outcomeKindCheck,
  policyRejection,
  clarificationRequired,
  type PolicyConfig,
  type PropertyCandidate,
  type IntegrityEvidence,
  type MaterialPayload,
  type TaskCaptureProposal,
  type ClarificationGap,
  type ClarificationRequired,
  type UnsupportedCapability,
  type PolicyRejectionCode,
  type PolicyRejection,
  type ProposalPrepared,
  type EligibleForExecution,
  type CallerExecutionRecord,
  type SuppliedExecutionOutcome,
  type Outcome,
} from './types.js';

export {
  parseUtcInstant,
  isUtcInstant,
  addUtcMilliseconds,
  compareUtcInstants,
  isExpired,
  type UtcInstant,
  type ParseUtcResult,
} from './instant.js';

export { preparePropertyLinkedTask, type PrepareCaptureInput } from './capture.js';

export {
  bindApprovalSnapshot,
  proposalDiffersFromSnapshot,
  evaluateApprovalPolicy,
  acceptSuppliedExecutionOutcome,
  type ApprovalPolicyInput,
} from './approval.js';
