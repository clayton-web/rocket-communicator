/**
 * Conversation thread model for the web /core chat. Mirrors the Android rc4 model
 * (`core/conversation/ConversationModels.kt` and `ConversationViewModel.kt`) so both clients
 * read the same server thread the same way: same phases, same parent selection, same notices.
 */

export type TurnPhase =
  | 'sending'
  | 'not_sent'
  | 'queued'
  | 'working'
  | 'needs_approval'
  | 'answered'
  | 'failed'
  | 'cancelled'
  | 'uncertain';

export type TurnKind = 'ask' | 'objective' | 'cancel' | 'other';

export type TurnNotice =
  | 'offline'
  | 'signed_out'
  | 'not_configured'
  | 'rejected'
  | 'unexpected'
  | 'already_finished'
  | 'cancel_requested'
  | 'cancel_failed'
  | 'approval_failed';

export type ConversationBanner =
  'offline' | 'signed_out' | 'not_configured' | 'history_unavailable' | 'core_off';

export interface PendingApproval {
  approvalId: string;
  summary: string;
  expiresAt: string;
  actionHash: string;
  /** Present when the approval is bound to a signed S2 action (confirmed only on the phone). */
  s2?: unknown;
}

export interface ExecutionAvailabilityView {
  state: 'waiting' | 'stopped';
  title: string;
  detail: string;
}

export interface ConversationTurn {
  /** Stable list key: the request id once recorded, else a local key. */
  key: string;
  requestId: string | null;
  parentRequestId: string | null;
  kind: TurnKind;
  message: string | null;
  answer: string | null;
  hasEmailDraft?: boolean;
  phase: TurnPhase;
  createdAt: string | null;
  textRetained: boolean;
  notice: TurnNotice | null;
  /** Held so a retry of an unsent turn maps to the same server request. */
  idempotencyKey: string | null;
  pendingApproval: PendingApproval | null;
  /** The bounded follow ended before the turn settled. */
  stillChecking: boolean;
  /** Worker unavailable or intentionally stopped; omitted when the worker is live. */
  executionAvailability: ExecutionAvailabilityView | null;
  attachments: TurnAttachment[];
  pendingAttachments: PendingAttachment[];
  uploadedAttachmentIds: string[];
}

/** One row of GET /api/v1/core/conversation. */
export interface ConversationAttachment {
  attachmentId: string;
  kind?: string;
  contentType?: string;
  fileName?: string;
  origin?: string;
  producer?: string | null;
  available?: boolean;
}

export interface ConversationItem {
  requestId: string;
  parentRequestId?: string | null;
  createdAt: string;
  status: string;
  kind: string;
  workflowId: string;
  message?: string | null;
  answer?: string | null;
  hasEmailDraft?: boolean;
  textRetained: boolean;
  outcomeKind?: string | null;
  errorClass?: string | null;
  attachments?: ConversationAttachment[];
}

export interface ConversationSummary {
  requestId: string;
  updatedAt: string;
  preview: string | null;
  textRetained: boolean;
}

export interface ConversationList {
  items: ConversationSummary[];
}

export interface TurnAttachment {
  attachmentId: string;
  fileName: string;
  isImage: boolean;
  fromAssistant: boolean;
  producer?: string | null;
  available: boolean;
}

export interface PendingAttachment {
  key: string;
  file: File;
  fileName: string;
  isImage: boolean;
}

export interface ConversationPage {
  items: ConversationItem[];
  nextCursor: string | null;
}

/** Turn, state and decision responses share this shape (CoreTurnResponse). */
export interface TurnPayload {
  requestId: string;
  status: string;
  workflowId?: string;
  created?: boolean;
  answer?: string | null;
  hasEmailDraft?: boolean;
  parentRequestId?: string | null;
  pendingApproval?: PendingApproval | null;
  executionAvailability?: ExecutionAvailabilityView | null;
  resultAttachments?: ConversationAttachment[];
}

export const MESSAGE_MAX = 16_000;

export function isActive(phase: TurnPhase): boolean {
  return phase === 'sending' || phase === 'queued' || phase === 'working';
}

export function phaseOf(status: string | null | undefined): TurnPhase {
  switch (status) {
    case 'pending':
      return 'queued';
    case 'running':
      return 'working';
    case 'awaiting_approval':
      return 'needs_approval';
    case 'completed':
      return 'answered';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'outcome_uncertain':
      return 'uncertain';
    default:
      return 'working';
  }
}

const STOP_STATUSES = new Set([
  'completed',
  'failed',
  'cancelled',
  'outcome_uncertain',
  'awaiting_approval',
]);

export function shouldStopPolling(status: string | null | undefined): boolean {
  return status != null && STOP_STATUSES.has(status);
}

/** Same schedule as Android rc4: 1 s for the first 5 reads, 2 s up to 15, then 5 s. */
export function pollDelayMs(attempt: number): number {
  if (attempt < 5) return 1_000;
  if (attempt < 15) return 2_000;
  return 5_000;
}

export const MAX_POLL_DURATION_MS = 180_000;

/** After the 180 s follow window, keep reading so a late answer still appears. */
export const SLOW_POLL_MS = 15_000;

export function pollWaitMs(attempt: number, elapsedMs: number): number {
  if (elapsedMs >= MAX_POLL_DURATION_MS) return SLOW_POLL_MS;
  return pollDelayMs(attempt);
}

export function kindOf(kind: string | null | undefined): TurnKind {
  switch (kind) {
    case 'ask':
      return 'ask';
    case 'objective':
      return 'objective';
    case 'cancel':
      return 'cancel';
    default:
      return 'other';
  }
}

function toTurnAttachment(attachment: ConversationAttachment): TurnAttachment {
  return {
    attachmentId: attachment.attachmentId,
    fileName: attachment.fileName ?? 'attachment',
    isImage: attachment.kind === 'image',
    fromAssistant: attachment.origin === 'assistant_result',
    ...(attachment.producer !== undefined ? { producer: attachment.producer } : {}),
    available: attachment.available ?? true,
  };
}

export function itemToTurn(item: ConversationItem): ConversationTurn {
  const retained = item.textRetained ?? true;
  return {
    key: item.requestId,
    requestId: item.requestId,
    parentRequestId: item.parentRequestId ?? null,
    kind: kindOf(item.kind),
    message: retained ? (item.message ?? null) : null,
    answer: retained ? (item.answer ?? null) : null,
    ...(item.hasEmailDraft && retained ? { hasEmailDraft: true } : {}),
    phase: phaseOf(item.status),
    createdAt: item.createdAt ?? null,
    textRetained: retained,
    notice: null,
    idempotencyKey: null,
    pendingApproval: null,
    stillChecking: false,
    executionAvailability: null,
    attachments: (item.attachments ?? []).map(toTurnAttachment),
    pendingAttachments: [],
    uploadedAttachmentIds: [],
  };
}

/** Applies a state read to a turn. Text the server no longer returns is kept as shown. */
export function applyPayload(turn: ConversationTurn, payload: TurnPayload): ConversationTurn {
  const phase = phaseOf(payload.status);
  const active = phase === 'queued' || phase === 'working';
  return {
    ...turn,
    requestId: payload.requestId ?? turn.requestId,
    parentRequestId: payload.parentRequestId ?? turn.parentRequestId,
    phase,
    answer: payload.answer ?? turn.answer,
    attachments:
      payload.resultAttachments === undefined
        ? turn.attachments
        : [
            ...turn.attachments.filter((a) => !a.fromAssistant),
            ...payload.resultAttachments
              .filter((a) => a.origin === 'assistant_result')
              .map(toTurnAttachment),
          ],
    ...(payload.hasEmailDraft ? { hasEmailDraft: true } : {}),
    pendingApproval: phase === 'needs_approval' ? (payload.pendingApproval ?? null) : null,
    stillChecking: active ? turn.stillChecking : false,
    executionAvailability: active ? (payload.executionAvailability ?? null) : null,
  };
}

/**
 * The parent a follow-up names: the newest recorded request in the thread. The server passes
 * over cancelled turns itself, as Android relies on.
 */
export function followUpParent(turns: ConversationTurn[]): string | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i].requestId) return turns[i].requestId;
  }
  return null;
}

export function canSend(input: {
  draft: string;
  busy: boolean;
  activeTurn: ConversationTurn | null;
  correctingKey: string | null;
}): boolean {
  return (
    input.draft.trim().length > 0 &&
    input.draft.length <= MESSAGE_MAX &&
    !input.busy &&
    (input.activeTurn === null || input.correctingKey !== null)
  );
}

export const NOTICE_TEXT: Record<TurnNotice, string> = {
  offline: 'Not sent: you’re offline.',
  signed_out: 'Not sent: you’re signed out.',
  not_configured: 'Not sent: Rocket isn’t configured.',
  rejected: 'Not sent: Rocket didn’t accept it.',
  unexpected: 'Not sent: something went wrong.',
  already_finished: 'It had already finished, so nothing was cancelled.',
  cancel_requested: 'Cancelling…',
  cancel_failed: 'Couldn’t cancel. Check again in a moment.',
  approval_failed: 'Approval wasn’t sent. Nothing was approved.',
};

export const BANNER_TEXT: Record<ConversationBanner, string> = {
  offline: 'You’re offline. Messages send when you retry.',
  signed_out: 'You’re signed out. Sign in again to continue.',
  not_configured: 'Rocket isn’t configured on this server.',
  history_unavailable: 'Couldn’t load this conversation.',
  core_off: 'Rocket Core is turned off on this server.',
};
