export type {
  OrganizationId,
  OwnerId,
  RecipientId,
  AssignmentId,
  CapabilityId,
  TaskId,
  TaskSuggestionId,
  SummaryPointId,
  SourceReferenceId,
  CommunicationAccountId,
  CommunicationEventId,
  GmailSyncRunId,
  TemporaryCommunicationExcerptId,
  UserId,
} from './types/ids.js';
export {
  asOrganizationId,
  asOwnerId,
  asUserId,
  asRecipientId,
  asAssignmentId,
  asCapabilityId,
  asTaskId,
  asTaskSuggestionId,
  asCommunicationAccountId,
  asCommunicationEventId,
  asGmailSyncRunId,
  asTemporaryCommunicationExcerptId,
} from './types/ids.js';
export type {
  Actor,
  OwnerActor,
  CapabilityActor,
  SystemActor,
  AuthenticatedRole,
} from './types/actor.js';
export { isOwner, isCapability, isSystem, ownerActor, systemActor } from './types/actor.js';
export type { UtcInstant } from './types/timestamps.js';
export { toUtcInstant, parseUtcInstant, addMilliseconds, MS_PER_DAY } from './types/timestamps.js';

export type { Recipient } from './entities/recipient.js';
export type { TaskSuggestion, TaskSuggestionStatus } from './entities/task-suggestion.js';
export { isTerminalSuggestionStatus } from './entities/task-suggestion.js';
export type { Task, TaskStatus, ActionableTaskStatus } from './entities/task.js';
export {
  isTerminalTaskStatus,
  isActionableTaskStatus,
  isAssignedToRecipient,
  isAssignedTo,
} from './entities/task.js';

export type {
  TaskSummaryPoint,
  SummaryPointKind,
  Sensitivity,
} from './value-objects/task-summary-point.js';
export {
  MAX_SUMMARY_POINTS,
  MAX_TEXT_VALUE_LENGTH,
  MAX_LABEL_LENGTH,
} from './value-objects/task-summary-point.js';
export type { SourceReference, SourceType } from './value-objects/source-reference.js';
export type {
  CommunicationProvider,
  CommunicationAccountStatus,
  GmailHistoryState,
  GmailSyncTrigger,
  GmailSyncOutcome,
  CommunicationEventStatus,
  CommunicationEventSourceType,
  SuggestionProcessingStatus,
  CommunicationAccount,
  CommunicationEvent,
  TemporaryCommunicationExcerpt,
  GmailSyncRun,
  AttachmentMetadataItem,
  ParsedGmailMessageFixture,
  RocketGeneratedMarker,
} from './value-objects/gmail.js';
export {
  DEFAULT_GMAIL_POLL_INTERVAL_MINUTES,
  DEFAULT_GMAIL_EXCERPT_RETENTION_DAYS,
  DEFAULT_SUGGESTION_PROCESSING_MAX_ATTEMPTS,
  MAX_GMAIL_EXCERPT_BYTES,
  MAX_GMAIL_SUBJECT_LENGTH,
  MAX_GMAIL_SNIPPET_LENGTH,
  MAX_GMAIL_TO_ADDRESSES,
  MAX_GMAIL_ATTACHMENT_METADATA_ITEMS,
  MAX_GMAIL_ATTACHMENT_FILENAME_LENGTH,
  MAX_GMAIL_HISTORY_PAGES_PER_RUN,
  MAX_GMAIL_MESSAGES_PER_RUN,
  GMAIL_INBOX_LABEL_ID,
  GMAIL_EXCLUDED_LABEL_IDS,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE,
  GMAIL_COMPOSE_SCOPE,
  ROCKET_GENERATED_HEADER_NAME,
  ROCKET_GENERATED_OWNER_EVENT_NOTIFICATION,
  assertGmailMailboxMatchesWorkspaceDomain,
  isGmailInboxEligible,
  isRocketGeneratedOwnerNotification,
  computeDefaultGmailExcerptPurgeAt,
  truncateUtf8Bytes,
  assertExcerptWithinCap,
  measureExcerptByteLength,
  truncateGmailSubject,
  truncateGmailSnippet,
  buildGmailDedupeKey,
} from './value-objects/gmail.js';
export {
  INBOX_ONLY_GMAIL_PERSIST_POLICY,
  EI_NON_INBOX_SUGGESTION_POLICY_VERSION,
  EMAIL_ATTENTION_CATEGORIES,
  EMAIL_ATTENTION_LEVELS,
  EMAIL_ATTENTION_STATES,
  isGmailPersistEligible,
  parseEmailIntelligenceLabelAllowlist,
  normalizeEmailIntelligenceSender,
  mapRelationshipLabelToEmailCategory,
  recognizeProfessionalEmail,
  isEmailAttentionCategory,
  isEmailAttentionLevel,
  isEmailAttentionState,
  shouldSurfaceEmailAttention,
  buildEmailAttentionAuditNote,
  EMAIL_INTELLIGENCE_SEND_KINDS,
  EMAIL_INTELLIGENCE_SEND_STATUSES,
  MAX_EMAIL_INTELLIGENCE_INSTRUCTION_LENGTH,
  MAX_EMAIL_INTELLIGENCE_DRAFT_LENGTH,
  MAX_EMAIL_INTELLIGENCE_FORWARD_INTRO_LENGTH,
  isEmailIntelligenceSendKind,
  isEmailIntelligenceSendStatus,
  looksLikeInvoiceEmail,
  sanitizeEmailIntelligenceOwnerText,
  buildSuggestedEmailReply,
  buildEmailIntelligenceDraftGenerationAuditNote,
  buildEmailIntelligenceCorrectionAuditNote,
  buildEmailIntelligenceInstructionAuditNote,
  buildEmailIntelligenceDraftEditAuditNote,
  buildEmailIntelligenceSendAuditNote,
} from './value-objects/email-intelligence.js';
export {
  PERSONAL_RELATIONSHIP_LABELS,
  normalizeMessagesPhoneNumber,
  looksLikeMessagesPhoneNumber,
  isPersonalRelationshipLabel,
  isMessagesOtpOrFinancial,
  matchMessagesContact,
  recognizeProfessionalMessage,
  decideMessagesIntake,
  buildMessagesAttentionAuditNote,
} from './value-objects/messages-intelligence.js';
export type {
  MessagesRecognitionContact,
  MessagesRecognitionInput,
  MessagesIntakeExclusionReason,
  MessagesIntakeDecision,
} from './value-objects/messages-intelligence.js';
export type {
  GmailPersistPolicy,
  EmailAttentionCategory,
  EmailAttentionLevel,
  EmailAttentionState,
  EmailAttentionRecord,
  EmailRecognitionContact,
  EmailRecognitionInput,
  EmailRecognitionResult,
  EmailIntelligenceSendKind,
  EmailIntelligenceSendStatus,
} from './value-objects/email-intelligence.js';
export type { TaskAssignment } from './value-objects/task-assignment.js';
export type {
  CapabilityAction,
  CapabilityStatus,
  CapabilityRevocationReason,
  CapabilityScope,
  AssignmentDeliveryStatus,
  TaskCapability,
  CapabilityAuditContext,
  OwnerAuditContext,
  ActionAttribution,
  CapabilityAuditOptions,
} from './value-objects/capability.js';
export {
  capabilityAttributionLabel,
  formatCapabilityAuditContext,
  computeCapabilityExpiresAt,
  DEFAULT_CAPABILITY_TTL_MS,
  DEFAULT_RECIPIENT_CAPABILITY_SCOPE,
} from './value-objects/capability.js';
export type {
  TaskOutcome,
  TaskOutcomeType,
  FollowUpProposal,
} from './value-objects/task-outcome.js';
export type { TaskNote } from './value-objects/task-note.js';
export type { ReminderMetadata, RetentionMetadata } from './value-objects/metadata.js';

export {
  DomainError,
  type DomainErrorCode,
  validationError,
  forbiddenError,
  invalidTransition,
  preconditionRequired,
  preconditionFailed,
  domainConflict,
} from './errors/domain-errors.js';

export {
  formatETag,
  parseETag,
  assertMatchingPrecondition,
  type ResourceKind,
} from './concurrency/etag.js';

export {
  computeExcerptPurgeAt,
  computeWorkflowSafetyCeilingPurgeAt,
  computeVisibleUntil,
  computeContentScrubAt,
  computeSuccessfulAudioDeletionAt,
  computeFailedAudioDeleteAt,
  buildCompletionRetention,
  buildDismissalRetention,
} from './retention/calculators.js';

export {
  computeExcerptEntitlementPurgeAt,
  resolveExcerptPurgeAt,
  type ExcerptEntitlementHolder,
} from './retention/excerpt-entitlement.js';

export {
  deriveTaskUrgency,
  DEFAULT_DUE_SOON_CALENDAR_DAYS,
  type DerivedTaskUrgency,
} from './derived/urgency.js';

export {
  pauseRemindersForWaiting,
  resumeReminders,
  stopReminders,
  recalculateReminderAfterSnooze,
  isReminderEligible,
} from './reminders/calculators.js';

export {
  REMINDER_SCHEDULING_TIME_ZONE,
  REMINDER_LOCAL_HOUR,
  REMINDER_LOCAL_MINUTE,
  OVERDUE_SUCCESSFUL_DELIVERY_CEILING,
  CONSECUTIVE_AMBIGUOUS_STOP_THRESHOLD,
} from './reminders/constants.js';
export {
  isLocalDate,
  parseLocalDate,
  localDateFromParts,
  localDateParts,
  addLocalDays,
  compareLocalDates,
  MIN_LOCAL_DATE_YEAR,
  MAX_LOCAL_DATE_YEAR,
  type LocalDate,
  type LocalDateParts,
} from './reminders/local-date.js';
export {
  resolveLocalWallClock,
  localDateOfInstant,
  type LocalWallClockInput,
  type LocalWallClockResolution,
  type LocalWallClockResolutionKind,
} from './reminders/occurrence.js';
export {
  hasReminderSchedule,
  decideAdvanceReminder,
  resolveAdvanceReminderEnabled,
  hasAdvanceOccurrenceElapsed,
  isAdvanceDeliveryWindowOpen,
  selectNextOverdueOccurrence,
  isDueDateChangeMaterial,
  countSuccessfulOverdueDeliveries,
  hasReachedOverdueDeliveryCeiling,
  hasReachedConsecutiveAmbiguousStop,
  AMBIGUITY_SEQUENCE_OUTCOMES,
  type AdvancePreferenceScheduleSnapshot,
  type AdvanceReminderDisposition,
  type AdvanceReminderEstablishmentInput,
  type NextOverdueOccurrenceInput,
  type ReminderOccurrence,
  type ReminderOccurrenceOutcome,
} from './reminders/schedule-policy.js';
export {
  decideReminderLifecycleIntent,
  decideReminderScheduling,
  mayReadReminderState,
  mayRemoveReminderDueDate,
  taskStatusAllowsActiveReminders,
  taskStatusStopsReminders,
  type ReminderLifecycleIntent,
  type ReminderLifecycleStopReason,
  type ReminderSchedulingDisposition,
  type ReminderSchedulingRefusal,
} from './reminders/eligibility.js';

export { validateSummaryPoints } from './validation/summary-points.js';

export {
  can,
  canOwner,
  canCapability,
  assertCan,
  assertOwner,
  assertGetDoesNotMutate,
  isCapabilityActiveForTask,
  type OwnerAction,
} from './policies/capabilities.js';
export {
  assertCapabilityActive,
  assertCapabilityBelongsToTask,
  assertCapabilityActionInScope,
  assertTaskAllowsCapabilityMutation,
  assertCapabilityPermitsAction,
  isCapabilityActive,
} from './policies/capability.policy.js';
export {
  assertVoiceCannotCreateTask,
  assertFollowUpRequiresSuggestion,
} from './policies/voice.policy.js';

export {
  approveTaskSuggestion,
  editTaskSuggestion,
  dismissTaskSuggestion,
  mergeTaskSuggestion,
  TERMINAL_SUGGESTION_STATUSES,
} from './state-machines/task-suggestion.machine.js';

export {
  createStandaloneTask,
  startTask,
  markTaskWaiting,
  resumeTask,
  completeTask,
  dismissTask,
  snoozeTask,
  addTaskNote,
  returnTaskToOwner,
  returnTaskToPrimary,
  requestClarification,
  submitWorkRequest,
  buildActionAttribution,
  buildOwnerAuditContext,
  MAX_TYPED_MESSAGE_LENGTH,
  TERMINAL_TASK_STATUSES,
  type ReturnTaskToOwnerResult,
  type ReturnToOwnerInvalidationHint,
} from './state-machines/task.machine.js';

export {
  issueTaskCapability,
  revokeCapability,
  markCapabilityExpired,
  invalidateCapabilityOnAssignmentChange,
} from './state-machines/capability.lifecycle.js';

export type { DomainEvent, DomainEventType } from './events/domain-events.js';

export { API_DOMAIN_STATUS_MAP } from './mapping/enum-parity.js';

export {
  HANDOFF_ACKNOWLEDGEMENT_V1,
  parseHandoffAcknowledgement,
  assertHandoffAcknowledgement,
  isGmailOriginSource,
  selectHandoffDeliveryPath,
  rejectClientDeliveryPathOverride,
  findExactGmailMessageId,
  hasUsableGmailSourceIdentifiers,
  canonicalizeHandoffFingerprint,
  computeHandoffRequestFingerprint,
  identityHandoffFingerprintHasher,
  evaluateGmailHandoffPrerequisites,
  evaluateIncompleteForwardPreflight,
  assertNoDeliveryPathFallbackOnForwardFailure,
  normalizeRecipientEmail,
  isValidRecipientEmailShape,
  assertValidRecipientEmail,
  assertValidRecipientDisplayName,
  evaluateRecipientForHandoff,
  planRecipientDeactivation,
  evaluateDuplicateRecipientEmail,
  evaluateHandoffIdempotency,
  classifySecurityInputChangeOnSameKey,
  isRecipientHandoffCapabilityActionable,
  assertRecipientHandoffCapabilityActionable,
  mapMatchedCapabilityAccessDenial,
  mapUnmatchedCapabilityAccessDenial,
  GENERIC_CAPABILITY_UNAUTHORIZED_MESSAGE,
  assertSingleActiveCapability,
  evaluateHandoffEligibility,
  intentModeToHandoffMode,
  planNewHandoffAttempt,
  planFailedAttemptRetry,
  planExplicitReforward,
  planReassignment,
  planDeliveryAccepted,
  planDeliveryFailed,
  planIdempotentPendingReplay,
  planIdempotentSentReplay,
  assertSentActivatesCapability,
  assertCreateTaskRejectsRecipientId,
  isUnassignedCreateTaskPath,
  assertHandoffAuditIntentIsPrivacySafe,
  isHandoffAuditIntentType,
  handoffOk,
  handoffFail,
  handoffFailureToDomainError,
  categoryForHandoffCode,
} from './handoff/index.js';
export type {
  HandoffAcknowledgement,
  HandoffDeliveryPath,
  HandoffAttemptStatus,
  HandoffMode,
  HandoffIdempotencyOutcomeKind,
  HandoffAuditIntentType,
  HandoffAuditIntent,
  HandoffAttempt,
  HandoffFingerprintInputs,
  HandoffFingerprintHasher,
  HandoffErrorCode,
  HandoffFailureCategory,
  HandoffFailure,
  HandoffResult,
  GmailConnectionFacts,
  GmailPrerequisiteInput,
  GmailForwardPreflightFacts,
  IncompleteForwardDecision,
  IdempotencyEvaluationInput,
  IdempotencyEvaluation,
  HandoffIntentMode,
  HandoffEligibilityInput,
  HandoffEligibilityOk,
  HandoffEffect,
  HandoffTransitionPlan,
  PlanNewHandoffAttemptInput,
} from './handoff/index.js';
