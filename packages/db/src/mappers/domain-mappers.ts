import type {
  ActionAttribution,
  CapabilityStatus,
  CapabilityScope,
  CommunicationAccount,
  CommunicationEvent,
  CommunicationEventSourceType,
  GmailSyncRun,
  ReminderMetadata,
  RetentionMetadata,
  SourceReference,
  Task,
  TaskAssignment,
  TaskCapability,
  TaskNote,
  TaskOutcome,
  TaskSuggestion,
  TaskSummaryPoint,
  TemporaryCommunicationExcerpt,
  Recipient,
  EmailAttentionRecord,
  EmailAttentionCategory,
  EmailAttentionLevel,
  EmailAttentionState,
} from '@aicaa/domain';
import {
  asAssignmentId,
  asCapabilityId,
  asCommunicationAccountId,
  asCommunicationEventId,
  asGmailSyncRunId,
  asOrganizationId,
  asOwnerId,
  asRecipientId,
  asTaskId,
  asTaskSuggestionId,
  asTemporaryCommunicationExcerptId,
  parseLocalDate,
  toUtcInstant,
  isEmailAttentionCategory,
  isEmailAttentionLevel,
  isEmailAttentionState,
} from '../../../domain/dist/index.js';
import type {
  AuditEvent as PrismaAuditEvent,
  CommunicationAccount as PrismaCommunicationAccount,
  CommunicationEvent as PrismaCommunicationEvent,
  GmailSyncRun as PrismaGmailSyncRun,
  HandoffAttempt as PrismaHandoffAttempt,
  InterpretationRun as PrismaInterpretationRun,
  TaskSuggestionRevision as PrismaTaskSuggestionRevision,
  TaskSuggestionResponsibilitySelection as PrismaTaskSuggestionResponsibilitySelection,
  Recipient as PrismaRecipient,
  Task as PrismaTask,
  TaskAssignment as PrismaAssignment,
  TaskCapability as PrismaCapability,
  TaskNote as PrismaNote,
  TaskSuggestion as PrismaSuggestion,
  TemporaryCommunicationExcerpt as PrismaTemporaryCommunicationExcerpt,
  EmailAttention as PrismaEmailAttention,
} from '../generated/client/index.js';
import { persistenceValidation } from '../errors/persistence-errors.js';

function asCommunicationEventSourceType(value: string): CommunicationEventSourceType {
  if (value === 'gmail' || value === 'google_messages') {
    return value;
  }
  throw persistenceValidation('CommunicationEvent sourceType is not a supported source.');
}

export function toIso(value: Date): string {
  return toUtcInstant(value);
}

export function fromIso(value: string | null | undefined): Date | null {
  if (value == null) {
    return null;
  }
  return new Date(value);
}

export function mapRecipient(row: PrismaRecipient): Recipient {
  return {
    id: asRecipientId(row.id),
    displayName: row.displayName,
    email: row.email,
    phone: row.phone ?? undefined,
    phoneNormalized: row.phoneNormalized ?? undefined,
    relationshipLabel: row.relationshipLabel ?? undefined,
    active: row.active,
    reminderPreferences:
      (row.reminderPreferences as unknown as Recipient['reminderPreferences']) ?? undefined,
    assignmentCategories:
      (row.assignmentCategories as unknown as Recipient['assignmentCategories']) ?? undefined,
  };
}

export function mapAssignment(row: PrismaAssignment): TaskAssignment {
  return {
    id: asAssignmentId(row.id),
    recipientId: asRecipientId(row.recipientId),
    intendedRecipientEmail: row.intendedRecipientEmail,
    assignedAt: toIso(row.assignedAt),
    assignedByOwnerId: asOwnerId(row.assignedByOwnerId),
    assignmentApprovedAt: row.assignmentApprovedAt ? toIso(row.assignmentApprovedAt) : undefined,
    allowedCapabilityActions: row.allowedCapabilityActions as unknown as CapabilityScope,
    capabilityStatus: (row.capabilityStatus as CapabilityStatus | null) ?? undefined,
    deliveryStatus: row.deliveryStatus ?? undefined,
    activeCapabilityId: row.activeCapabilityId ?? undefined,
  };
}

export function mapNote(row: PrismaNote): TaskNote {
  return {
    id: row.id,
    body: row.body,
    createdAt: toIso(row.createdAt),
    attribution: row.attribution as unknown as ActionAttribution,
  };
}

export function mapTask(
  row: PrismaTask,
  assignment: PrismaAssignment | null,
  notes: PrismaNote[],
): Task {
  const prior = row.priorActionableStatus;
  return {
    id: asTaskId(row.id),
    organizationId: asOrganizationId(row.organizationId),
    status: row.status,
    priorActionableStatus:
      prior === 'open' || prior === 'in_progress' ? prior : prior == null ? null : undefined,
    summaryPoints: row.summaryPoints as unknown as TaskSummaryPoint[],
    assignment: assignment && assignment.clearedAt == null ? mapAssignment(assignment) : undefined,
    sourceReference: (row.sourceReference as unknown as SourceReference | null) ?? undefined,
    dueAt: row.dueAt ? toIso(row.dueAt) : null,
    dueLocalDate: row.dueLocalDate ? parseLocalDate(row.dueLocalDate) : null,
    waitingUntil: row.waitingUntil ? toIso(row.waitingUntil) : null,
    priority: row.priority ?? undefined,
    outcome: (row.outcome as unknown as TaskOutcome | null) ?? undefined,
    notes: notes.map(mapNote),
    reminder: row.reminder as unknown as ReminderMetadata,
    retention: row.retention as unknown as RetentionMetadata,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function mapSuggestion(row: PrismaSuggestion): TaskSuggestion {
  return {
    id: asTaskSuggestionId(row.id),
    organizationId: asOrganizationId(row.organizationId),
    status: row.status,
    summaryPoints: row.summaryPoints as unknown as TaskSummaryPoint[],
    sourceReference: (row.sourceReference as unknown as SourceReference | null) ?? undefined,
    proposedRecipientId: row.proposedRecipientId ?? undefined,
    proposedDueAt: row.proposedDueAt ? toIso(row.proposedDueAt) : undefined,
    proposedPriority: row.proposedPriority ?? undefined,
    voiceOriginated: row.voiceOriginated,
    sourceCommunicationEventId: row.sourceCommunicationEventId
      ? asCommunicationEventId(row.sourceCommunicationEventId)
      : null,
    sourceExcerptId: row.sourceExcerptId
      ? asTemporaryCommunicationExcerptId(row.sourceExcerptId)
      : null,
    approvedTaskId: row.approvedTaskId ? asTaskId(row.approvedTaskId) : null,
    mergedIntoTaskId: row.mergedIntoTaskId ? asTaskId(row.mergedIntoTaskId) : null,
    retention: row.retention as unknown as RetentionMetadata,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

/**
 * A suggestion together with the interpretation occurrence that owns it (D161).
 *
 * `interpretationRunId` is persistence-only provenance. It stays off the `@aicaa/domain`
 * `TaskSuggestion` entity (InterpretationRun has no domain entity) and out of the public
 * TaskSuggestion contract.
 */
export type TaskSuggestionWithInterpretationRun = TaskSuggestion & {
  interpretationRunId: string | null;
};

export function mapSuggestionWithInterpretationRun(
  row: PrismaSuggestion,
): TaskSuggestionWithInterpretationRun {
  return {
    ...mapSuggestion(row),
    interpretationRunId: row.interpretationRunId ?? null,
  };
}

export function mapCapability(row: PrismaCapability): TaskCapability & {
  tokenHash: string;
  organizationId: string;
  actionableAt: string | null;
} {
  return {
    id: asCapabilityId(row.id),
    taskId: asTaskId(row.taskId),
    assignmentId: asAssignmentId(row.assignmentId),
    recipientId: row.recipientId ? asRecipientId(row.recipientId) : undefined,
    intendedRecipientEmail: row.intendedRecipientEmail,
    scope: row.scope as unknown as CapabilityScope,
    status: row.status as CapabilityStatus,
    issuedAt: toIso(row.issuedAt),
    expiresAt: toIso(row.expiresAt),
    revokedAt: row.revokedAt ? toIso(row.revokedAt) : null,
    lastUsedAt: row.lastUsedAt ? toIso(row.lastUsedAt) : null,
    revocationReason: row.revocationReason ?? null,
    tokenHash: row.tokenHash,
    organizationId: row.organizationId,
    actionableAt: row.actionableAt ? toIso(row.actionableAt) : null,
  };
}

export type AuditEventRecord = {
  id: string;
  organizationId: string;
  actorKind: 'owner' | 'capability' | 'system';
  ownerId?: string;
  capabilityId?: string;
  systemId?: string;
  assignmentId?: string;
  taskId?: string;
  suggestionId?: string;
  communicationAccountId?: string;
  communicationEventId?: string;
  gmailSyncRunId?: string;
  intendedRecipientEmail?: string;
  action: string;
  outcome: 'succeeded' | 'denied' | 'failed';
  resourceVersion?: number;
  taskStatus?: string;
  note?: string;
  requestId?: string;
  correlationId?: string | null;
  attributionLabel?: string;
  recordedAt: string;
};

export function mapAuditEvent(row: PrismaAuditEvent): AuditEventRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    actorKind: row.actorKind,
    ownerId: row.ownerId ?? undefined,
    capabilityId: row.capabilityId ?? undefined,
    systemId: row.systemId ?? undefined,
    assignmentId: row.assignmentId ?? undefined,
    taskId: row.taskId ?? undefined,
    suggestionId: row.suggestionId ?? undefined,
    communicationAccountId: row.communicationAccountId ?? undefined,
    communicationEventId: row.communicationEventId ?? undefined,
    gmailSyncRunId: row.gmailSyncRunId ?? undefined,
    intendedRecipientEmail: row.intendedRecipientEmail ?? undefined,
    action: row.action,
    outcome: row.outcome,
    resourceVersion: row.resourceVersion ?? undefined,
    taskStatus: row.taskStatus ?? undefined,
    note: row.note ?? undefined,
    requestId: row.requestId ?? undefined,
    correlationId: row.correlationId,
    attributionLabel: row.attributionLabel ?? undefined,
    recordedAt: toIso(row.recordedAt),
  };
}

export function mapCommunicationAccount(row: PrismaCommunicationAccount): CommunicationAccount {
  return {
    id: asCommunicationAccountId(row.id),
    organizationId: asOrganizationId(row.organizationId),
    provider: row.provider,
    emailAddress: row.emailAddress,
    externalAccountId: row.externalAccountId,
    status: row.status,
    historyId: row.historyId,
    historyState: row.historyState,
    connectedAt: row.connectedAt ? toIso(row.connectedAt) : null,
    disconnectedAt: row.disconnectedAt ? toIso(row.disconnectedAt) : null,
    lastSyncAt: row.lastSyncAt ? toIso(row.lastSyncAt) : null,
    lastSuccessAt: row.lastSuccessAt ? toIso(row.lastSuccessAt) : null,
    lastErrorCode: row.lastErrorCode,
    lastErrorAt: row.lastErrorAt ? toIso(row.lastErrorAt) : null,
    syncLockUntil: row.syncLockUntil ? toIso(row.syncLockUntil) : null,
  };
}

export type GmailOAuthCredentialRecord = {
  id: string;
  accountId: string;
  organizationId: string;
  encryptedRefreshToken: string;
  encryptedAccessToken: string | null;
  accessTokenExpiresAt: string | null;
  grantedScopes: string;
  tokenType: string | null;
  encryptionKeyVersion: string;
};

export function mapCommunicationEvent(row: PrismaCommunicationEvent): CommunicationEvent {
  const sourceType = asCommunicationEventSourceType(row.sourceType);
  if (sourceType === 'gmail' && row.accountId == null) {
    throw persistenceValidation('Gmail CommunicationEvent requires an accountId.');
  }
  if (sourceType === 'google_messages' && row.accountId != null) {
    throw persistenceValidation(
      'Google Messages CommunicationEvent must not reference a CommunicationAccount.',
    );
  }
  return {
    id: asCommunicationEventId(row.id),
    organizationId: asOrganizationId(row.organizationId),
    accountId: row.accountId ? asCommunicationAccountId(row.accountId) : null,
    sourceType,
    providerMessageId: row.providerMessageId,
    providerThreadId: row.providerThreadId,
    dedupeKey: row.dedupeKey,
    internalDate: toIso(row.internalDate),
    receivedAt: toIso(row.receivedAt),
    fromAddress: row.fromAddress,
    toAddresses: row.toAddresses as unknown as string[],
    subject: row.subject,
    snippet: row.snippet,
    labelIds: row.labelIds as unknown as string[],
    hasAttachments: row.hasAttachments,
    attachmentMetadata:
      row.attachmentMetadata as unknown as CommunicationEvent['attachmentMetadata'],
    status: row.status,
    ingestRunId: row.ingestRunId ? asGmailSyncRunId(row.ingestRunId) : null,
    purgeAt: row.purgeAt ? toIso(row.purgeAt) : null,
    suggestionProcessingStatus: row.suggestionProcessingStatus,
    suggestionProcessedAt: row.suggestionProcessedAt ? toIso(row.suggestionProcessedAt) : null,
    suggestionProcessingAttempts: row.suggestionProcessingAttempts,
    suggestionLastErrorCode: row.suggestionLastErrorCode,
    suggestionClaimUntil: row.suggestionClaimUntil ? toIso(row.suggestionClaimUntil) : null,
    suggestionClaimOwner: row.suggestionClaimOwner,
    suggestionPolicyVersion: row.suggestionPolicyVersion,
  };
}

export function mapTemporaryCommunicationExcerpt(
  row: PrismaTemporaryCommunicationExcerpt,
): TemporaryCommunicationExcerpt {
  return {
    id: asTemporaryCommunicationExcerptId(row.id),
    organizationId: asOrganizationId(row.organizationId),
    communicationEventId: asCommunicationEventId(row.communicationEventId),
    content: row.content,
    byteLength: row.byteLength,
    purgeAt: toIso(row.purgeAt),
    purgedAt: row.purgedAt ? toIso(row.purgedAt) : null,
  };
}

export function mapGmailSyncRun(row: PrismaGmailSyncRun): GmailSyncRun {
  return {
    id: asGmailSyncRunId(row.id),
    organizationId: asOrganizationId(row.organizationId),
    accountId: asCommunicationAccountId(row.accountId),
    trigger: row.trigger,
    outcome: row.outcome,
    startedAt: toIso(row.startedAt),
    finishedAt: row.finishedAt ? toIso(row.finishedAt) : null,
    historyIdBefore: row.historyIdBefore,
    historyIdAfter: row.historyIdAfter,
    messagesExamined: row.messagesExamined,
    eventsCreated: row.eventsCreated,
    eventsUpdated: row.eventsUpdated,
    messagesSkipped: row.messagesSkipped,
    retryable: row.retryable,
    errorCode: row.errorCode,
    requestId: row.requestId,
  };
}

export type PersistedHandoffAttempt = {
  id: string;
  organizationId: string;
  taskId: string;
  recipientId: string;
  assignmentId: string;
  capabilityId: string;
  acknowledgement: string;
  deliveryPath: 'gmail_forward' | 'assignment_email';
  status: 'pending' | 'sent' | 'failed';
  intent: 'initial' | 'retry_failed' | 'explicit_reforward' | 'reassignment';
  idempotencyKey: string;
  requestFingerprint: string;
  providerMessageId: string | null;
  providerAcceptedAt: string | null;
  failureCode: string | null;
  failureCategory:
    | 'validation'
    | 'authorization'
    | 'concurrency'
    | 'domain_conflict'
    | 'retryable_dependency'
    | 'not_found'
    | 'provider'
    | null;
  failureFingerprint: string | null;
  retryable: boolean | null;
  attemptCount: number;
  priorAttemptId: string | null;
  rootAttemptId: string | null;
  createdAt: string;
  updatedAt: string;
};

export function mapHandoffAttempt(row: PrismaHandoffAttempt): PersistedHandoffAttempt {
  return {
    id: row.id,
    organizationId: row.organizationId,
    taskId: row.taskId,
    recipientId: row.recipientId,
    assignmentId: row.assignmentId,
    capabilityId: row.capabilityId,
    acknowledgement: row.acknowledgement,
    deliveryPath: row.deliveryPath,
    status: row.status,
    intent: row.intent,
    idempotencyKey: row.idempotencyKey,
    requestFingerprint: row.requestFingerprint,
    providerMessageId: row.providerMessageId,
    providerAcceptedAt: row.providerAcceptedAt ? toIso(row.providerAcceptedAt) : null,
    failureCode: row.failureCode,
    failureCategory: row.failureCategory,
    failureFingerprint: row.failureFingerprint,
    retryable: row.retryable,
    attemptCount: row.attemptCount,
    priorAttemptId: row.priorAttemptId,
    rootAttemptId: row.rootAttemptId,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

/** Completed InterpretationRun row mapped to ISO timestamps (D161 persistence foundation). */
export type PersistedInterpretationRun = {
  id: string;
  organizationId: string;
  idempotencyKey: string;
  requestFingerprint: string;
  sourceKind: 'owner_manual_capture' | 'gmail' | 'google_messages';
  outcome: 'proposals_created' | 'no_proposals';
  modelVersion: string;
  policyVersion: string;
  requestId: string;
  createdAt: string;
};

export function mapInterpretationRun(row: PrismaInterpretationRun): PersistedInterpretationRun {
  return {
    id: row.id,
    organizationId: row.organizationId,
    idempotencyKey: row.idempotencyKey,
    requestFingerprint: row.requestFingerprint,
    sourceKind: row.sourceKind,
    outcome: row.outcome,
    modelVersion: row.modelVersion,
    policyVersion: row.policyVersion,
    requestId: row.requestId,
    createdAt: toIso(row.createdAt),
  };
}

/** TaskSuggestion revision-evidence row mapped to ISO timestamps (D155 persistence foundation). */
export type PersistedTaskSuggestionRevision = {
  id: string;
  organizationId: string;
  suggestionId: string;
  revisionNumber: number;
  authorKind: 'ai' | 'owner';
  summaryPoints: TaskSummaryPoint[];
  proposedDueAt: string | null;
  proposedPriority: 'low' | 'normal' | 'high' | 'urgent' | null;
  proposedRecipientId: string | null;
  createdAt: string;
};

export function mapTaskSuggestionRevision(
  row: PrismaTaskSuggestionRevision,
): PersistedTaskSuggestionRevision {
  return {
    id: row.id,
    organizationId: row.organizationId,
    suggestionId: row.suggestionId,
    revisionNumber: row.revisionNumber,
    authorKind: row.authorKind,
    summaryPoints: row.summaryPoints as unknown as TaskSummaryPoint[],
    proposedDueAt: row.proposedDueAt ? toIso(row.proposedDueAt) : null,
    proposedPriority: row.proposedPriority ?? null,
    proposedRecipientId: row.proposedRecipientId ?? null,
    createdAt: toIso(row.createdAt),
  };
}

/**
 * Acceptance-time Owner responsibility-selection evidence row with ISO timestamps (D168).
 *
 * Evidence of the Owner's initial choice at acceptance. Not current responsibility, not custody,
 * not assignment, not delivery. `partyKind` is the only affirmative signal: a null `recipientId`
 * never means the Owner selected Me.
 */
export type PersistedResponsibilitySelection = {
  id: string;
  organizationId: string;
  suggestionId: string;
  taskId: string;
  partyKind: 'owner' | 'recipient';
  recipientId: string | null;
  selectedByOwnerId: string;
  selectedAt: string;
  createdAt: string;
};

export function mapResponsibilitySelection(
  row: PrismaTaskSuggestionResponsibilitySelection,
): PersistedResponsibilitySelection {
  return {
    id: row.id,
    organizationId: row.organizationId,
    suggestionId: row.suggestionId,
    taskId: row.taskId,
    partyKind: row.partyKind,
    recipientId: row.recipientId ?? null,
    selectedByOwnerId: row.selectedByOwnerId,
    selectedAt: toIso(row.selectedAt),
    createdAt: toIso(row.createdAt),
  };
}

export function mapEmailAttention(row: PrismaEmailAttention): EmailAttentionRecord {
  if (!isEmailAttentionCategory(row.category)) {
    throw persistenceValidation('EmailAttention category is not a supported EI category.');
  }
  if (!isEmailAttentionLevel(row.attentionLevel)) {
    throw persistenceValidation('EmailAttention attentionLevel is not a supported EI level.');
  }
  if (!isEmailAttentionState(row.state)) {
    throw persistenceValidation('EmailAttention state is not a supported EI state.');
  }
  return {
    id: row.id,
    organizationId: row.organizationId,
    communicationEventId: asCommunicationEventId(row.communicationEventId),
    communicationAccountId: row.communicationAccountId,
    providerThreadId: row.providerThreadId,
    category: row.category as EmailAttentionCategory,
    attentionLevel: row.attentionLevel as EmailAttentionLevel,
    state: row.state as EmailAttentionState,
    laterUntil: row.laterUntil ? toIso(row.laterUntil) : null,
    firstShownAt: row.firstShownAt ? toIso(row.firstShownAt) : null,
    lastShownAt: row.lastShownAt ? toIso(row.lastShownAt) : null,
    recognizedAt: toIso(row.recognizedAt),
  };
}
