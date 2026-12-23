import 'server-only';
import { randomBytes } from 'node:crypto';
import {
  asCommunicationEventId,
  asTemporaryCommunicationExcerptId,
  computeDefaultGmailExcerptPurgeAt,
  isGmailPersistEligible,
  isRocketGeneratedOwnerNotification,
  MAX_GMAIL_HISTORY_PAGES_PER_RUN,
  MAX_GMAIL_MESSAGES_PER_RUN,
  type CommunicationAccount,
  type GmailSyncOutcome,
  type GmailSyncRun,
  type GmailSyncTrigger,
  type ParsedGmailMessageFixture,
} from '@aicaa/domain';
import type { CreateAuditEventInput, DbClient } from '@aicaa/db';
import { logDatabaseRuntimeFailure } from '@/lib/db/diagnostics';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { enforceExcerptRetention } from '@/lib/retention/excerpt-purge';
import {
  isOwnerEventCaptureEnabled,
  OWNER_NOTIFICATION_INTENT_ID_PREFIX,
} from '@/lib/notifications/capture-config';
import { GmailConfigError } from './config';
import { isEmailIntelligenceEnabled, resolveGmailPersistPolicy } from './email-intelligence-config';
import { GmailRequestError } from './errors';
import {
  defaultGmailApiClient,
  extractMessageIdsFromHistory,
  listMessages as defaultListMessages,
  type GmailApiClient,
  type GmailHistoryListResponse,
  type GmailHistoryRecord,
} from './gmail-api-client';
import { getGmailAccessToken, type GmailAccessTokenProvider } from './access-token';
import { normalizeGmailMessage } from './normalize';
import { mapConnectionToDto, type GmailConnectionDto } from './connection-dto';
import { CIPHERTEXT_PURPOSE, decryptToken } from './token-encryption';
import { classifyGmailPersistenceFailure, isGmailSyncError, GmailSyncError } from './sync-errors';
import { logGmailSyncFailure, type GmailSyncFailureStage } from './sync-diagnostics';
import type { OwnerGmailContext } from './service';

/**
 * Who observed the Gmail channel going down, for the Owner notification that reports it
 * (A8.5d, D133). Distinct from `GMAIL_POLL_SYSTEM_ID`, which names the worker holding a sync lock:
 * an Owner pressing "sync now" is how a lapsed grant gets noticed, not how it lapsed, so the actor
 * on the event is this either way.
 */
export const GMAIL_CHANNEL_SYSTEM_ID = 'gmail_channel' as const;

/** Sync lock TTL — long enough for a bounded multi-page run. */
export const SYNC_LOCK_TTL_MS = 5 * 60 * 1000;

/** Soft cap on history pages processed in one Owner request. */
export const MAX_HISTORY_PAGES_PER_RUN = MAX_GMAIL_HISTORY_PAGES_PER_RUN;

/** Soft cap on messages fetched in one Owner request. */
export const MAX_MESSAGES_PER_RUN = MAX_GMAIL_MESSAGES_PER_RUN;

/** Safety margin subtracted from last successful sync when listing Inbox by date. */
export const GMAIL_GAP_RECOVERY_SAFETY_MARGIN_MS = 2 * 24 * 60 * 60 * 1000;

/** Soft cap on users.messages.list pages scanned in one recovery invocation. */
export const MAX_GMAIL_LIST_PAGES_PER_RUN = 10;

const GMAIL_GAP_RECOVERY_CURSOR_ACTION = 'gmail_gap_recovery_cursor';
const GMAIL_GAP_RECOVERY_SKIP_ACTION = 'gmail_gap_recovery_skip';

export interface GmailSyncEngineDeps {
  gmailClient?: GmailApiClient;
  getAccessToken?: GmailAccessTokenProvider;
}

export type GmailSyncActorRef =
  { kind: 'owner'; ownerId: string } | { kind: 'system'; systemId: string };

export interface GmailAccountSyncContext {
  db: DbClient;
  organizationId: string;
  accountId: string;
  /** Caller-supplied trigger. Owner wrapper computes initial|manual. Cron always passes 'cron'. */
  trigger: GmailSyncTrigger;
  actor: GmailSyncActorRef;
  now: string;
  requestId: string;
  /**
   * Cron must never initial-seed. When false and account needs initial, refuse without calling Gmail.
   * Cron path sets allowInitial=false. Owner path sets allowInitial=true.
   */
  allowInitial: boolean;
  /**
   * Owner-only explicit confirmation to abandon an unusable history interval and reseed
   * from users.getProfile. Cron/poll and OAuth reconnect must never set this.
   */
  confirmHistoryCursorReseed?: boolean;
}

/** Exact confirmation token required to reseed a resync_required history cursor. */
export const GMAIL_HISTORY_CURSOR_RESEED_CONFIRMATION = 'acknowledged_continuity_gap' as const;

export type GmailAccountSyncResult =
  | { status: 'completed'; run: GmailSyncRun; connection: GmailConnectionDto }
  | { status: 'skipped_locked'; connection: GmailConnectionDto | null };

export interface OwnerGmailSyncResult {
  run: GmailSyncRun;
  connection: GmailConnectionDto;
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString('base64url')}`;
}

function ownerAudit(input: {
  action: string;
  organizationId: string;
  ownerId: string;
  communicationAccountId?: string;
  gmailSyncRunId?: string;
  now: string;
  requestId?: string;
  outcome?: 'succeeded' | 'failed';
  note?: string;
}): CreateAuditEventInput {
  return {
    id: newId('audit'),
    organizationId: input.organizationId,
    actorKind: 'owner',
    ownerId: input.ownerId,
    communicationAccountId: input.communicationAccountId,
    gmailSyncRunId: input.gmailSyncRunId,
    action: input.action,
    outcome: input.outcome ?? 'succeeded',
    note: input.note,
    requestId: input.requestId,
    recordedAt: input.now,
  };
}

function systemAudit(input: {
  action: string;
  organizationId: string;
  systemId: string;
  communicationAccountId?: string;
  now: string;
  requestId?: string;
  outcome?: 'succeeded' | 'failed';
  note?: string;
}): CreateAuditEventInput {
  return {
    id: newId('audit'),
    organizationId: input.organizationId,
    actorKind: 'system',
    systemId: input.systemId,
    communicationAccountId: input.communicationAccountId,
    action: input.action,
    outcome: input.outcome ?? 'succeeded',
    requestId: input.requestId,
    recordedAt: input.now,
    note: input.note,
  };
}

/**
 * Record the channel becoming unusable, atomically (A8.5d, D133).
 *
 * Replaces a status write followed by a separate audit write. Both facts now commit together, and
 * the status write is compare-and-set on `status = 'connected'`, so this is a transition or it is
 * nothing — which is what makes "one notification per outage" true even if a future caller reaches
 * here twice for the same lapse.
 *
 * The audit is built by the caller and passed through unchanged, so an Owner's manual sync keeps
 * recording an Owner-attributed failure and the cron keeps recording a system-attributed one, both
 * with the action strings they have always used. Only the notification's own attribution is fixed at
 * `system`: the transition is Google's doing, not the Owner's, whoever happened to notice it.
 *
 * The capture decision is taken before the transaction opens, so with capture off no statement is
 * issued against an A8.5 table (D135).
 */
async function persistChannelUnavailable(
  ctx: GmailAccountSyncContext,
  runtime: DbRuntime,
  input: {
    account: CommunicationAccount;
    transition: 'needs_reauth' | 'resync_required';
    errorCode: string;
    audit: CreateAuditEventInput;
  },
): Promise<CommunicationAccount> {
  const result = await runtime.persistGmailChannelUnavailableTransaction({
    db: ctx.db,
    organizationId: ctx.organizationId,
    accountId: input.account.id,
    transition: input.transition,
    errorCode: input.errorCode,
    at: ctx.now,
    audit: input.audit,
    ownerNotification: isOwnerEventCaptureEnabled()
      ? {
          id: newId(OWNER_NOTIFICATION_INTENT_ID_PREFIX),
          systemId: GMAIL_CHANNEL_SYSTEM_ID,
        }
      : undefined,
  });
  return result.account;
}

function toParsedFixture(
  normalized: ReturnType<typeof normalizeGmailMessage>,
  syncedAt: string,
): ParsedGmailMessageFixture {
  const eventId = asCommunicationEventId(newId('cevt'));
  const fixture: ParsedGmailMessageFixture = {
    eventId,
    providerMessageId: normalized.providerMessageId,
    providerThreadId: normalized.providerThreadId,
    internalDate: normalized.internalDate,
    receivedAt: normalized.receivedAt ?? normalized.internalDate,
    fromAddress: normalized.fromAddress,
    toAddresses: normalized.toAddresses,
    subject: normalized.subject,
    snippet: normalized.snippet,
    labelIds: normalized.labelIds,
    hasAttachments: normalized.hasAttachments,
    attachmentMetadata: normalized.attachmentMetadata,
  };

  if (
    isGmailPersistEligible(normalized.labelIds, resolveGmailPersistPolicy()) &&
    normalized.excerptContent &&
    normalized.excerptContent.length > 0
  ) {
    fixture.excerptId = asTemporaryCommunicationExcerptId(newId('tcex'));
    fixture.excerptContent = normalized.excerptContent;
    fixture.excerptPurgeAt = computeDefaultGmailExcerptPurgeAt(syncedAt);
  }

  return fixture;
}

/**
 * Choose historyIdAfter for a committed page.
 * When more pages remain, advance only through the max record id on this page so later
 * pages are not skipped if the run stops early. On the final page, use mailbox historyId.
 */
export function resolveHistoryIdAfter(
  page: GmailHistoryListResponse,
  hasMorePages: boolean,
  fallback: string,
): string {
  if (!hasMorePages) {
    return String(page.historyId ?? fallback);
  }
  let maxId: bigint | null = null;
  for (const record of page.history ?? []) {
    if (record.id == null || record.id === '') {
      continue;
    }
    try {
      const value = BigInt(String(record.id));
      if (maxId == null || value > maxId) {
        maxId = value;
      }
    } catch {
      // Non-numeric ids: keep as string fallback via lexicographic max below.
    }
  }
  if (maxId != null) {
    return maxId.toString();
  }
  return String(page.historyId ?? fallback);
}

/**
 * Select a prefix of complete history records that fits in the remaining message
 * budget. Gmail history.list pages are not all-or-nothing: advancing to the last
 * completed record id lets the next poll continue without skipping messages.
 *
 * A single record larger than `maxMessagesPerRun` is still selected when the run
 * has examined nothing yet, so a bulk label/archive event cannot livelock at
 * examined=0. Later records on that page wait for a subsequent run.
 */
export function selectHistoryRecordsWithinBudget(input: {
  history: readonly GmailHistoryRecord[] | undefined;
  additionalLabelIds?: readonly string[];
  fetchedMessageIds: ReadonlySet<string>;
  remainingBudget: number;
  examined: number;
  maxMessagesPerRun?: number;
}): {
  records: GmailHistoryRecord[];
  messageIds: string[];
  processedEntirePage: boolean;
} {
  const additionalLabelIds = input.additionalLabelIds ?? [];
  const maxMessagesPerRun = input.maxMessagesPerRun ?? MAX_MESSAGES_PER_RUN;
  const pageRecords = input.history ?? [];
  const records: GmailHistoryRecord[] = [];
  const messageIds: string[] = [];
  const seen = new Set(input.fetchedMessageIds);

  for (let index = 0; index < pageRecords.length; index += 1) {
    const record = pageRecords[index]!;
    const recordMessageIds = extractMessageIdsFromHistory([record], additionalLabelIds).filter(
      (messageId) => !seen.has(messageId),
    );
    const nextCount = messageIds.length + recordMessageIds.length;
    if (nextCount > input.remainingBudget) {
      if (
        records.length === 0 &&
        input.examined === 0 &&
        recordMessageIds.length > maxMessagesPerRun
      ) {
        records.push(record);
        for (const messageId of recordMessageIds) {
          seen.add(messageId);
          messageIds.push(messageId);
        }
        return {
          records,
          messageIds,
          processedEntirePage: index === pageRecords.length - 1,
        };
      }
      return { records, messageIds, processedEntirePage: false };
    }

    records.push(record);
    for (const messageId of recordMessageIds) {
      seen.add(messageId);
      messageIds.push(messageId);
    }
  }

  return { records, messageIds, processedEntirePage: true };
}

function needsInitialCursor(account: CommunicationAccount): boolean {
  return account.historyState === 'unset' || account.historyId == null;
}

function needsGapRecovery(account: CommunicationAccount): boolean {
  return account.status === 'resync_required' || account.historyState === 'resync_required';
}

export function gmailGapRecoveryAfterQuery(input: {
  lastSuccessAt: string | null;
  connectedAt: string | null;
  now: string;
}): string {
  // lastSyncAt is updated by partial recovery commits, so it must not define the window.
  const anchor = input.lastSuccessAt ?? input.connectedAt ?? input.now;
  const afterMs = Date.parse(anchor) - GMAIL_GAP_RECOVERY_SAFETY_MARGIN_MS;
  const unixSeconds = Math.max(0, Math.floor(afterMs / 1000));
  return `after:${unixSeconds}`;
}

/**
 * Shared Gmail History sync for Owner manual/initial and system cron (A5.4 / A5.5).
 * Lock conflicts never throw — callers receive skipped_locked.
 */
export async function runGmailAccountSync(
  ctx: GmailAccountSyncContext,
  deps: GmailSyncEngineDeps = {},
): Promise<GmailAccountSyncResult> {
  const runtime = await loadDbRuntime();
  await enforceExcerptRetention(ctx.db, ctx.now);
  const gmailClient = deps.gmailClient ?? defaultGmailApiClient;
  const tokenProvider = deps.getAccessToken ?? getGmailAccessToken;
  const orgId = ctx.organizationId;

  let account: CommunicationAccount;
  try {
    account = await runtime.getCommunicationAccountById(ctx.db, orgId, ctx.accountId);
  } catch {
    throw new GmailRequestError('not_found', 'No Gmail account is connected.');
  }
  if (account.status === 'disconnected') {
    throw new GmailRequestError('not_found', 'No Gmail account is connected.');
  }

  if (!ctx.allowInitial && needsInitialCursor(account)) {
    throw new GmailRequestError('conflict', 'Gmail account requires initial sync before polling.');
  }

  const runId = newId('gsrun');
  const isInitial = needsInitialCursor(account);

  if (account.status === 'needs_reauth') {
    return {
      status: 'completed',
      ...(await finishEarly(ctx, runtime, account, runId, 'needs_reauth', 'needs_reauth')),
    };
  }

  const wantsReseed = ctx.actor.kind === 'owner' && ctx.confirmHistoryCursorReseed === true;
  if (wantsReseed) {
    if (account.historyState !== 'resync_required') {
      throw new GmailRequestError(
        'conflict',
        'Gmail history cursor reseed is only allowed when historyState is resync_required.',
      );
    }
    if (account.status !== 'connected' && account.status !== 'resync_required') {
      throw new GmailRequestError('conflict', 'Gmail account is not ready to synchronize.');
    }
  } else if (needsGapRecovery(account)) {
    if (account.status !== 'connected' && account.status !== 'resync_required') {
      throw new GmailRequestError('conflict', 'Gmail account is not ready to synchronize.');
    }
  } else if (account.status !== 'connected') {
    throw new GmailRequestError('conflict', 'Gmail account is not ready to synchronize.');
  }

  const lockUntil = new Date(new Date(ctx.now).getTime() + SYNC_LOCK_TTL_MS).toISOString();
  const lock = await runtime.acquireGmailSyncLock(
    ctx.db,
    orgId,
    account.id,
    lockUntil,
    ctx.now,
    runId,
  );
  if (!lock.acquired) {
    return {
      status: 'skipped_locked',
      connection: lock.account ? mapConnectionToDto(lock.account) : null,
    };
  }

  let completed: OwnerGmailSyncResult | undefined;
  let runCreated = false;
  const progress: SyncProgress = { stage: 'create_run' };

  try {
    const run = await runtime.createGmailSyncRun(ctx.db, {
      id: runId,
      organizationId: orgId,
      accountId: account.id,
      trigger: ctx.trigger,
      startedAt: ctx.now,
      historyIdBefore: account.historyId,
      requestId: ctx.requestId,
    });
    runCreated = true;
    void run;

    if (ctx.actor.kind === 'owner') {
      await runtime.createAuditEvent(
        ctx.db,
        ownerAudit({
          action: 'gmail_manual_sync_started',
          organizationId: orgId,
          ownerId: ctx.actor.ownerId,
          communicationAccountId: account.id,
          now: ctx.now,
          requestId: ctx.requestId,
        }),
      );
    }

    let accessToken: string | undefined;
    try {
      progress.stage = 'load_credential';
      const credential = await runtime.getGmailOAuthCredentialByAccountId(
        ctx.db,
        orgId,
        account.id,
      );
      if (!credential?.encryptedRefreshToken) {
        throw new GmailSyncError('needs_reauth', 'Gmail credential is missing.');
      }
      const refreshToken = decryptToken(
        credential.encryptedRefreshToken,
        CIPHERTEXT_PURPOSE.GMAIL_REFRESH_TOKEN,
      );
      progress.stage = 'refresh_token';
      accessToken = await tokenProvider({ refreshToken });
    } catch (error) {
      const syncError = toSyncError(error);
      if (syncError.code === 'needs_reauth') {
        const marked = await persistChannelUnavailable(ctx, runtime, {
          account,
          transition: 'needs_reauth',
          errorCode: syncError.code,
          audit:
            ctx.actor.kind === 'owner'
              ? ownerAudit({
                  action: 'gmail_manual_sync_failed',
                  organizationId: orgId,
                  ownerId: ctx.actor.ownerId,
                  communicationAccountId: account.id,
                  now: ctx.now,
                  requestId: ctx.requestId,
                  outcome: 'failed',
                })
              : systemAudit({
                  action: 'gmail_needs_reauth',
                  organizationId: orgId,
                  systemId: ctx.actor.systemId,
                  communicationAccountId: account.id,
                  now: ctx.now,
                  requestId: ctx.requestId,
                  outcome: 'failed',
                }),
        });
        const finished = await runtime.finishGmailSyncRun(ctx.db, {
          organizationId: orgId,
          runId,
          outcome: 'needs_reauth',
          finishedAt: ctx.now,
          retryable: false,
          errorCode: syncError.code,
        });
        completed = { run: finished, connection: mapConnectionToDto(marked) };
      } else {
        const finished = await finishFailure(runtime, ctx, runId, account.id, syncError);
        const latest =
          (await runtime.getCommunicationAccountByOrganization(ctx.db, orgId)) ?? account;
        completed = { run: finished, connection: mapConnectionToDto(latest) };
      }
    }

    if (!completed && accessToken) {
      if (wantsReseed) {
        completed = await runHistoryCursorReseed(
          ctx,
          runtime,
          gmailClient,
          accessToken,
          account,
          runId,
          progress,
        );
      } else if (isInitial) {
        completed = await runInitialCursor(
          ctx,
          runtime,
          gmailClient,
          accessToken,
          account,
          runId,
          progress,
        );
      } else if (needsGapRecovery(account)) {
        completed = await runInboxGapRecovery(
          ctx,
          runtime,
          gmailClient,
          accessToken,
          account,
          runId,
          true,
          progress,
        );
      } else {
        try {
          completed = await runIncrementalHistory(
            ctx,
            runtime,
            gmailClient,
            accessToken,
            account,
            runId,
            progress,
          );
        } catch (error) {
          const syncError = toSyncError(error);
          if (syncError.code !== 'invalid_history') {
            throw error;
          }
          const marked = await persistChannelUnavailable(ctx, runtime, {
            account,
            transition: 'resync_required',
            errorCode: syncError.code,
            audit:
              ctx.actor.kind === 'owner'
                ? ownerAudit({
                    action: 'gmail_resync_required',
                    organizationId: orgId,
                    ownerId: ctx.actor.ownerId,
                    communicationAccountId: account.id,
                    now: ctx.now,
                    requestId: ctx.requestId,
                    outcome: 'failed',
                  })
                : systemAudit({
                    action: 'gmail_resync_required',
                    organizationId: orgId,
                    systemId: ctx.actor.systemId,
                    communicationAccountId: account.id,
                    now: ctx.now,
                    requestId: ctx.requestId,
                    outcome: 'failed',
                  }),
          });
          completed = await runInboxGapRecovery(
            ctx,
            runtime,
            gmailClient,
            accessToken,
            marked,
            runId,
            false,
            progress,
          );
        }
      }
    }
  } catch (error) {
    if (error instanceof GmailRequestError) {
      throw error;
    }

    logDatabaseRuntimeFailure(error, { requestId: ctx.requestId });
    const syncError = toSyncError(error);
    logGmailSyncFailure(error, {
      requestId: ctx.requestId,
      trigger: ctx.trigger,
      stage: progress.stage,
      syncErrorCode: syncError.code,
      retryable: syncError.retryable,
    });
    if (syncError.code === 'needs_reauth' && runCreated) {
      const marked = await persistChannelUnavailable(ctx, runtime, {
        account,
        transition: 'needs_reauth',
        errorCode: syncError.code,
        audit:
          ctx.actor.kind === 'owner'
            ? ownerAudit({
                action: 'gmail_manual_sync_failed',
                organizationId: orgId,
                ownerId: ctx.actor.ownerId,
                communicationAccountId: account.id,
                now: ctx.now,
                requestId: ctx.requestId,
                outcome: 'failed',
              })
            : systemAudit({
                action: 'gmail_needs_reauth',
                organizationId: orgId,
                systemId: ctx.actor.systemId,
                communicationAccountId: account.id,
                now: ctx.now,
                requestId: ctx.requestId,
                outcome: 'failed',
              }),
      });
      const finished = await runtime.finishGmailSyncRun(ctx.db, {
        organizationId: orgId,
        runId,
        outcome: 'needs_reauth',
        finishedAt: ctx.now,
        retryable: false,
        errorCode: syncError.code,
      });
      completed = { run: finished, connection: mapConnectionToDto(marked) };
    } else if (syncError.code === 'invalid_history' && runCreated) {
      const marked = await persistChannelUnavailable(ctx, runtime, {
        account,
        transition: 'resync_required',
        errorCode: syncError.code,
        audit:
          ctx.actor.kind === 'owner'
            ? ownerAudit({
                action: 'gmail_resync_required',
                organizationId: orgId,
                ownerId: ctx.actor.ownerId,
                communicationAccountId: account.id,
                now: ctx.now,
                requestId: ctx.requestId,
                outcome: 'failed',
              })
            : systemAudit({
                action: 'gmail_resync_required',
                organizationId: orgId,
                systemId: ctx.actor.systemId,
                communicationAccountId: account.id,
                now: ctx.now,
                requestId: ctx.requestId,
                outcome: 'failed',
              }),
      });
      const finished = await runtime.finishGmailSyncRun(ctx.db, {
        organizationId: orgId,
        runId,
        outcome: 'resync_required',
        finishedAt: ctx.now,
        retryable: false,
        errorCode: syncError.code,
        historyIdAfter: account.historyId,
      });
      completed = { run: finished, connection: mapConnectionToDto(marked) };
    } else if (runCreated) {
      const finished = await finishFailure(runtime, ctx, runId, account.id, syncError);
      const latest =
        (await runtime.getCommunicationAccountByOrganization(ctx.db, orgId)) ?? account;
      completed = { run: finished, connection: mapConnectionToDto(latest) };
    } else {
      throw syncError;
    }
  } finally {
    try {
      const released = await runtime.releaseGmailSyncLock(
        ctx.db,
        orgId,
        account.id,
        runId,
        new Date().toISOString(),
      );
      if (completed) {
        completed.connection = mapConnectionToDto(released.account);
      }
    } catch {
      // Lock release is best-effort; expiry reclaim covers stale locks.
    }
  }

  if (!completed) {
    throw new GmailSyncError('unknown');
  }
  return { status: 'completed', run: completed.run, connection: completed.connection };
}

/**
 * Owner-triggered Gmail History sync (A5.4). Thin wrapper over runGmailAccountSync.
 * Lock conflicts throw GmailSyncError('lock_conflict') for HTTP 409 mapping.
 */
export async function runOwnerGmailSync(
  ctx: OwnerGmailContext,
  deps: GmailSyncEngineDeps = {},
  options: { confirmHistoryCursorReseed?: boolean } = {},
): Promise<OwnerGmailSyncResult> {
  const runtime = await loadDbRuntime();
  const orgId = ctx.owner.organizationId;

  const account = await runtime.getCommunicationAccountByOrganization(ctx.db, orgId);
  if (!account || account.status === 'disconnected') {
    throw new GmailRequestError('not_found', 'No Gmail account is connected.');
  }

  const isInitial = needsInitialCursor(account);
  const trigger: GmailSyncTrigger =
    options.confirmHistoryCursorReseed === true ? 'manual' : isInitial ? 'initial' : 'manual';

  const result = await runGmailAccountSync(
    {
      db: ctx.db,
      organizationId: orgId,
      accountId: account.id,
      trigger,
      actor: { kind: 'owner', ownerId: ctx.owner.ownerId },
      now: ctx.now,
      requestId: ctx.requestId,
      allowInitial: true,
      confirmHistoryCursorReseed: options.confirmHistoryCursorReseed === true,
    },
    deps,
  );

  if (result.status === 'skipped_locked') {
    throw new GmailSyncError('lock_conflict');
  }
  return { run: result.run, connection: result.connection };
}

type DbRuntime = Awaited<ReturnType<typeof loadDbRuntime>>;
type SyncProgress = { stage: GmailSyncFailureStage };

async function finishEarly(
  ctx: GmailAccountSyncContext,
  runtime: DbRuntime,
  account: CommunicationAccount,
  runId: string,
  outcome: GmailSyncOutcome,
  errorCode: string,
): Promise<OwnerGmailSyncResult> {
  await runtime.createGmailSyncRun(ctx.db, {
    id: runId,
    organizationId: ctx.organizationId,
    accountId: account.id,
    trigger: ctx.trigger,
    startedAt: ctx.now,
    historyIdBefore: account.historyId,
    requestId: ctx.requestId,
  });
  const run = await runtime.finishGmailSyncRun(ctx.db, {
    organizationId: ctx.organizationId,
    runId,
    outcome,
    finishedAt: ctx.now,
    retryable: false,
    errorCode,
    historyIdAfter: account.historyId,
  });

  if (ctx.actor.kind === 'system') {
    if (outcome === 'needs_reauth') {
      await runtime.createAuditEvent(
        ctx.db,
        systemAudit({
          action: 'gmail_needs_reauth',
          organizationId: ctx.organizationId,
          systemId: ctx.actor.systemId,
          communicationAccountId: account.id,
          now: ctx.now,
          requestId: ctx.requestId,
          outcome: 'failed',
        }),
      );
    } else if (outcome === 'resync_required') {
      await runtime.createAuditEvent(
        ctx.db,
        systemAudit({
          action: 'gmail_resync_required',
          organizationId: ctx.organizationId,
          systemId: ctx.actor.systemId,
          communicationAccountId: account.id,
          now: ctx.now,
          requestId: ctx.requestId,
          outcome: 'failed',
        }),
      );
    }
  }

  return { run, connection: mapConnectionToDto(account) };
}

async function runInitialCursor(
  ctx: GmailAccountSyncContext,
  runtime: DbRuntime,
  gmailClient: GmailApiClient,
  accessToken: string,
  account: CommunicationAccount,
  runId: string,
  progress: SyncProgress,
): Promise<OwnerGmailSyncResult> {
  progress.stage = 'list_history';
  const profile = await gmailClient.getProfile(accessToken);
  const historyIdAfter = String(profile.historyId);

  progress.stage = 'persist_history_page';
  const page = await runtime.persistGmailHistoryPageTransaction({
    db: ctx.db,
    organizationId: ctx.organizationId,
    accountId: account.id,
    historyIdBefore: null,
    historyIdAfter,
    ingestRunId: runId,
    syncedAt: ctx.now,
    messages: [],
  });

  progress.stage = 'finish_run';
  const run = await runtime.finishGmailSyncRun(ctx.db, {
    organizationId: ctx.organizationId,
    runId,
    outcome: 'succeeded',
    finishedAt: ctx.now,
    historyIdAfter,
    messagesExamined: 0,
    eventsCreated: 0,
    eventsUpdated: 0,
    messagesSkipped: 0,
    retryable: false,
    errorCode: null,
  });

  if (ctx.actor.kind === 'owner') {
    await runtime.createAuditEvent(
      ctx.db,
      ownerAudit({
        action: 'gmail_manual_sync_succeeded',
        organizationId: ctx.organizationId,
        ownerId: ctx.actor.ownerId,
        communicationAccountId: account.id,
        now: ctx.now,
        requestId: ctx.requestId,
      }),
    );
  }

  return { run, connection: mapConnectionToDto(page.account) };
}

/**
 * Owner-triggered no-backfill cursor reseed after resync_required.
 * Records the stale cursor as historyIdBefore and the current profile historyId as
 * historyIdAfter. The abandoned interval is a continuity gap, not a full resync.
 */
async function runHistoryCursorReseed(
  ctx: GmailAccountSyncContext,
  runtime: DbRuntime,
  gmailClient: GmailApiClient,
  accessToken: string,
  account: CommunicationAccount,
  runId: string,
  progress: SyncProgress,
): Promise<OwnerGmailSyncResult> {
  progress.stage = 'list_history';
  const profile = await gmailClient.getProfile(accessToken);
  const historyIdAfter = String(profile.historyId);

  progress.stage = 'persist_history_page';
  const page = await runtime.persistGmailHistoryPageTransaction({
    db: ctx.db,
    organizationId: ctx.organizationId,
    accountId: account.id,
    historyIdBefore: account.historyId,
    historyIdAfter,
    ingestRunId: runId,
    syncedAt: ctx.now,
    messages: [],
  });

  const run = await runtime.finishGmailSyncRun(ctx.db, {
    organizationId: ctx.organizationId,
    runId,
    outcome: 'succeeded',
    finishedAt: ctx.now,
    historyIdAfter,
    messagesExamined: 0,
    eventsCreated: 0,
    eventsUpdated: 0,
    messagesSkipped: 0,
    retryable: false,
    errorCode: null,
  });

  if (ctx.actor.kind === 'owner') {
    await runtime.createAuditEvent(
      ctx.db,
      ownerAudit({
        action: 'gmail_history_cursor_reseeded',
        organizationId: ctx.organizationId,
        ownerId: ctx.actor.ownerId,
        communicationAccountId: account.id,
        gmailSyncRunId: runId,
        now: ctx.now,
        requestId: ctx.requestId,
        note: 'history cursor reseeded; continuity gap acknowledged',
      }),
    );
  }

  return { run, connection: mapConnectionToDto(page.account) };
}

/**
 * Recover missed Inbox mail after an expired or unusable history cursor.
 * Capture the current profile historyId before listing, persist through the existing
 * history-page transaction, and advance the cursor only after the bounded window is done.
 */
async function loadGapRecoveryCheckpoint(
  ctx: GmailAccountSyncContext,
  account: CommunicationAccount,
  continuing: boolean,
): Promise<{ capturedHistoryId: string | null; skippedIds: Set<string> }> {
  // Anchor on the last completed sync, not lastErrorAt. Marking resync_required writes
  // lastErrorAt at the same instant as the first recovery audits, and needs_reauth or
  // reconnect can move lastErrorAt/connectedAt without ending the recovery episode.
  // When lastSuccessAt is null, only a continued unfinished recovery may reuse rows.
  if (!account.lastSuccessAt && !continuing) {
    return { capturedHistoryId: null, skippedIds: new Set() };
  }
  const since = account.lastSuccessAt ? new Date(account.lastSuccessAt) : null;
  const rows = await ctx.db.auditEvent.findMany({
    where: {
      organizationId: ctx.organizationId,
      communicationAccountId: account.id,
      action: { in: [GMAIL_GAP_RECOVERY_CURSOR_ACTION, GMAIL_GAP_RECOVERY_SKIP_ACTION] },
      ...(since ? { recordedAt: { gt: since } } : {}),
    },
    select: { action: true, note: true },
    orderBy: { recordedAt: 'asc' },
  });
  let capturedHistoryId: string | null = null;
  const skippedIds = new Set<string>();
  for (const row of rows) {
    if (row.action === GMAIL_GAP_RECOVERY_CURSOR_ACTION && row.note) {
      capturedHistoryId = row.note;
    }
    if (row.action === GMAIL_GAP_RECOVERY_SKIP_ACTION && row.note) {
      skippedIds.add(row.note);
    }
  }
  return { capturedHistoryId, skippedIds };
}

async function recordGapRecoveryAudit(
  ctx: GmailAccountSyncContext,
  runtime: DbRuntime,
  account: CommunicationAccount,
  runId: string,
  action: string,
  note: string,
): Promise<void> {
  await runtime.createAuditEvent(
    ctx.db,
    ctx.actor.kind === 'owner'
      ? ownerAudit({
          action,
          organizationId: ctx.organizationId,
          ownerId: ctx.actor.ownerId,
          communicationAccountId: account.id,
          gmailSyncRunId: runId,
          now: ctx.now,
          requestId: ctx.requestId,
          note,
        })
      : systemAudit({
          action,
          organizationId: ctx.organizationId,
          systemId: ctx.actor.systemId,
          communicationAccountId: account.id,
          now: ctx.now,
          requestId: ctx.requestId,
          note,
        }),
  );
}

async function runInboxGapRecovery(
  ctx: GmailAccountSyncContext,
  runtime: DbRuntime,
  gmailClient: GmailApiClient,
  accessToken: string,
  account: CommunicationAccount,
  runId: string,
  continuing: boolean,
  progress: SyncProgress,
): Promise<OwnerGmailSyncResult> {
  progress.stage = 'gap_recovery';
  const listMessages = gmailClient.listMessages ?? defaultListMessages;
  const checkpoint = await loadGapRecoveryCheckpoint(ctx, account, continuing);
  let capturedHistoryId = checkpoint.capturedHistoryId;
  if (!capturedHistoryId) {
    const profile = await gmailClient.getProfile(accessToken);
    capturedHistoryId = String(profile.historyId);
    await recordGapRecoveryAudit(
      ctx,
      runtime,
      account,
      runId,
      GMAIL_GAP_RECOVERY_CURSOR_ACTION,
      capturedHistoryId,
    );
  }
  const persistPolicy = resolveGmailPersistPolicy();
  const labelIdsToList = ['INBOX', ...persistPolicy.additionalLabelIds];
  const query = gmailGapRecoveryAfterQuery({
    lastSuccessAt: account.lastSuccessAt,
    connectedAt: account.connectedAt,
    now: ctx.now,
  });

  const listedIds: string[] = [];
  const seenIds = new Set<string>();
  let listingIncomplete = false;
  const maxExamined = MAX_MESSAGES_PER_RUN * 2;

  for (const labelId of labelIdsToList) {
    let pageToken: string | undefined;
    while (listedIds.length < maxExamined) {
      const page = await listMessages({
        accessToken,
        labelIds: [labelId],
        q: query,
        pageToken,
        maxResults: 100,
      });
      const pageIds = page.messages.map((message) => message.id);
      const existing = await runtime.listCommunicationEventsByProviderMessageIds(
        ctx.db,
        ctx.organizationId,
        pageIds,
      );
      const existingIds = new Set(existing.map((event) => event.providerMessageId));
      for (const messageId of pageIds) {
        if (seenIds.has(messageId)) {
          continue;
        }
        seenIds.add(messageId);
        if (existingIds.has(messageId) || checkpoint.skippedIds.has(messageId)) {
          continue;
        }
        listedIds.push(messageId);
        if (listedIds.length >= maxExamined) {
          break;
        }
      }
      if (!page.nextPageToken) {
        break;
      }
      pageToken = page.nextPageToken;
      if (listedIds.length >= maxExamined) {
        listingIncomplete = true;
        break;
      }
    }
    if (listedIds.length >= maxExamined) {
      listingIncomplete = true;
      break;
    }
  }

  const fixtures: ParsedGmailMessageFixture[] = [];
  let messagesExamined = 0;
  let messagesSkipped = 0;
  let missingIndex = 0;
  while (
    missingIndex < listedIds.length &&
    fixtures.length < MAX_MESSAGES_PER_RUN &&
    messagesExamined < maxExamined
  ) {
    const messageId = listedIds[missingIndex]!;
    missingIndex += 1;
    try {
      const raw = await gmailClient.getMessage({ accessToken, messageId });
      messagesExamined += 1;
      const normalized = normalizeGmailMessage(raw);
      if (isRocketGeneratedOwnerNotification(normalized.rocketGeneratedMarkers)) {
        messagesSkipped += 1;
        checkpoint.skippedIds.add(messageId);
        await recordGapRecoveryAudit(
          ctx,
          runtime,
          account,
          runId,
          GMAIL_GAP_RECOVERY_SKIP_ACTION,
          messageId,
        );
        continue;
      }
      fixtures.push(toParsedFixture(normalized, ctx.now));
    } catch (error) {
      if (isGmailSyncError(error) && error.code === 'malformed_message') {
        messagesExamined += 1;
        messagesSkipped += 1;
        checkpoint.skippedIds.add(messageId);
        await recordGapRecoveryAudit(
          ctx,
          runtime,
          account,
          runId,
          GMAIL_GAP_RECOVERY_SKIP_ACTION,
          messageId,
        );
        continue;
      }
      throw error;
    }
  }

  const moreMissing = missingIndex < listedIds.length || listingIncomplete;
  const incomplete = moreMissing;
  const historyIdBefore = account.historyId;
  progress.stage = 'persist_history_page';
  const persisted = await runtime.persistGmailHistoryPageTransaction({
    db: ctx.db,
    organizationId: ctx.organizationId,
    accountId: account.id,
    historyIdBefore,
    historyIdAfter: incomplete ? String(historyIdBefore) : capturedHistoryId,
    ingestRunId: runId,
    syncedAt: ctx.now,
    messages: fixtures,
    persistPolicy,
    recordEmailAttention: isEmailIntelligenceEnabled(),
    holdCursor: incomplete,
  });

  const outcome: GmailSyncOutcome = incomplete ? 'partial' : 'succeeded';
  const run = await runtime.finishGmailSyncRun(ctx.db, {
    organizationId: ctx.organizationId,
    runId,
    outcome,
    finishedAt: ctx.now,
    historyIdAfter: incomplete ? historyIdBefore : capturedHistoryId,
    messagesExamined,
    eventsCreated: persisted.eventsCreated,
    eventsUpdated: persisted.eventsUpdated,
    messagesSkipped: messagesSkipped + persisted.messagesSkipped,
    retryable: incomplete,
    errorCode: null,
  });

  if (ctx.actor.kind === 'owner') {
    await runtime.createAuditEvent(
      ctx.db,
      ownerAudit({
        action: 'gmail_manual_sync_succeeded',
        organizationId: ctx.organizationId,
        ownerId: ctx.actor.ownerId,
        communicationAccountId: account.id,
        now: ctx.now,
        requestId: ctx.requestId,
      }),
    );
  }

  return { run, connection: mapConnectionToDto(persisted.account) };
}

async function runIncrementalHistory(
  ctx: GmailAccountSyncContext,
  runtime: DbRuntime,
  gmailClient: GmailApiClient,
  accessToken: string,
  account: CommunicationAccount,
  runId: string,
  progress: SyncProgress,
): Promise<OwnerGmailSyncResult> {
  const startHistoryId = String(account.historyId);
  let currentHistoryId = startHistoryId;
  let pageToken: string | undefined;
  let pagesProcessed = 0;
  let messagesExamined = 0;
  let eventsCreated = 0;
  let eventsUpdated = 0;
  let messagesSkipped = 0;
  let latestAccount = account;
  let stoppedEarly = false;
  const fetchedMessageIds = new Set<string>();

  while (pagesProcessed < MAX_HISTORY_PAGES_PER_RUN) {
    const remainingMessages = MAX_MESSAGES_PER_RUN - messagesExamined;
    if (remainingMessages <= 0) {
      stoppedEarly = true;
      break;
    }

    progress.stage = 'list_history';
    const historyPage = await gmailClient.listHistory({
      accessToken,
      startHistoryId,
      pageToken,
    });

    const persistPolicy = resolveGmailPersistPolicy();
    const selection = selectHistoryRecordsWithinBudget({
      history: historyPage.history,
      additionalLabelIds: persistPolicy.additionalLabelIds,
      fetchedMessageIds,
      remainingBudget: remainingMessages,
      examined: messagesExamined,
    });
    // Do not skip unprocessed records: stop before a record that does not fit.
    if (selection.records.length === 0 && !selection.processedEntirePage) {
      stoppedEarly = true;
      break;
    }

    const fixtures: ParsedGmailMessageFixture[] = [];
    for (const messageId of selection.messageIds) {
      try {
        progress.stage = 'get_message';
        const raw = await gmailClient.getMessage({ accessToken, messageId });
        fetchedMessageIds.add(messageId);
        messagesExamined += 1;
        const normalized = normalizeGmailMessage(raw);

        // D136 self-ingestion protection, at the earliest point where the answer is knowable
        // (A8.5c). Rocket's Owner Event Notifications are sent from the connected mailbox to
        // itself, so Gmail labels them `INBOX` and D068 would otherwise admit them: the assistant
        // would read its own mail, excerpt it, and offer the Owner a Task Suggestion derived from a
        // notification about a Task they already have.
        //
        // Skipping here rather than at persistence is what makes the protection complete. No
        // fixture is built, so no `TemporaryCommunicationExcerpt` is created; no
        // `CommunicationEvent` exists, so A6 never has a suggestion candidate to claim. Nothing
        // downstream has to remember to check again.
        //
        // The exclusion is exactly this marker. Sent-and-inboxed mail, self-addressed mail, and
        // mail from the connected address are all still ingested under the ordinary D068 rules,
        // because each is something the Owner might genuinely want noticed.
        if (isRocketGeneratedOwnerNotification(normalized.rocketGeneratedMarkers)) {
          messagesSkipped += 1;
          continue;
        }

        fixtures.push(toParsedFixture(normalized, ctx.now));
      } catch (error) {
        if (isGmailSyncError(error) && error.code === 'malformed_message') {
          messagesSkipped += 1;
          continue;
        }
        throw error;
      }
    }

    const pageFullyProcessed = selection.processedEntirePage;
    const hasMorePages = Boolean(historyPage.nextPageToken);
    const historyIdAfter = pageFullyProcessed
      ? resolveHistoryIdAfter(historyPage, hasMorePages, currentHistoryId)
      : resolveHistoryIdAfter({ history: selection.records }, true, currentHistoryId);

    const recordEmailAttention = isEmailIntelligenceEnabled();
    const persistBatches: ParsedGmailMessageFixture[][] = [];
    if (fixtures.length === 0) {
      persistBatches.push([]);
    } else {
      for (let offset = 0; offset < fixtures.length; offset += MAX_MESSAGES_PER_RUN) {
        persistBatches.push(fixtures.slice(offset, offset + MAX_MESSAGES_PER_RUN));
      }
    }

    for (let batchIndex = 0; batchIndex < persistBatches.length; batchIndex += 1) {
      const isLastBatch = batchIndex === persistBatches.length - 1;
      progress.stage = 'persist_history_page';
      const persisted = await runtime.persistGmailHistoryPageTransaction({
        db: ctx.db,
        organizationId: ctx.organizationId,
        accountId: account.id,
        historyIdBefore: currentHistoryId,
        // Keep the cursor in place until every batch of an oversized record commits.
        historyIdAfter: isLastBatch ? historyIdAfter : currentHistoryId,
        ingestRunId: runId,
        syncedAt: ctx.now,
        messages: persistBatches[batchIndex]!,
        persistPolicy,
        recordEmailAttention,
      });

      eventsCreated += persisted.eventsCreated;
      eventsUpdated += persisted.eventsUpdated;
      messagesSkipped += persisted.messagesSkipped;
      latestAccount = persisted.account;
    }

    currentHistoryId = historyIdAfter;
    pagesProcessed += 1;

    if (!pageFullyProcessed) {
      stoppedEarly = true;
      break;
    }
    if (!hasMorePages) {
      stoppedEarly = false;
      break;
    }
    pageToken = historyPage.nextPageToken;
    if (pagesProcessed >= MAX_HISTORY_PAGES_PER_RUN) {
      stoppedEarly = true;
      break;
    }
  }

  const outcome: GmailSyncOutcome = stoppedEarly ? 'partial' : 'succeeded';
  const run = await runtime.finishGmailSyncRun(ctx.db, {
    organizationId: ctx.organizationId,
    runId,
    outcome,
    finishedAt: ctx.now,
    historyIdAfter: currentHistoryId,
    messagesExamined,
    eventsCreated,
    eventsUpdated,
    messagesSkipped,
    retryable: stoppedEarly,
    errorCode: null,
  });

  if (ctx.actor.kind === 'owner') {
    await runtime.createAuditEvent(
      ctx.db,
      ownerAudit({
        action: 'gmail_manual_sync_succeeded',
        organizationId: ctx.organizationId,
        ownerId: ctx.actor.ownerId,
        communicationAccountId: account.id,
        now: ctx.now,
        requestId: ctx.requestId,
      }),
    );
  }

  return { run, connection: mapConnectionToDto(latestAccount) };
}

async function finishFailure(
  runtime: DbRuntime,
  ctx: GmailAccountSyncContext,
  runId: string,
  accountId: string,
  syncError: GmailSyncError,
): Promise<GmailSyncRun> {
  const outcome: GmailSyncOutcome = syncError.retryable ? 'retryable_failure' : 'permanent_failure';
  const run = await runtime.finishGmailSyncRun(ctx.db, {
    organizationId: ctx.organizationId,
    runId,
    outcome,
    finishedAt: ctx.now,
    retryable: syncError.retryable,
    errorCode: syncError.code,
  });
  if (ctx.actor.kind === 'owner') {
    await runtime.createAuditEvent(
      ctx.db,
      ownerAudit({
        action: 'gmail_manual_sync_failed',
        organizationId: ctx.organizationId,
        ownerId: ctx.actor.ownerId,
        communicationAccountId: accountId,
        now: ctx.now,
        requestId: ctx.requestId,
        outcome: 'failed',
      }),
    );
  }
  return run;
}

function toSyncError(error: unknown): GmailSyncError {
  if (error instanceof GmailSyncError) {
    return error;
  }
  if (error instanceof GmailConfigError) {
    return new GmailSyncError('configuration_error');
  }
  if (
    error &&
    typeof error === 'object' &&
    'name' in error &&
    (error as { name?: string }).name === 'TokenEncryptionError'
  ) {
    return new GmailSyncError('configuration_error', 'Gmail credential decryption failed.');
  }
  const persistenceFailure = classifyGmailPersistenceFailure(error);
  if (persistenceFailure) {
    return persistenceFailure;
  }
  return new GmailSyncError('unknown');
}
