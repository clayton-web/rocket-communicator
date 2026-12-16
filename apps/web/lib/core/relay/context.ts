/**
 * Carried context for a stateless relay run. F-1 showed a later run cannot see an
 * earlier run (T3) and that context placed in the task text works (T3b).
 * Core therefore resends the relevant earlier turns with every job.
 */

export interface RelayContextTurn {
  readonly requestId: string;
  readonly owner: string | null;
  readonly rocket: string | null;
}

export interface RelayInputRef {
  readonly attachmentId: string;
  readonly mime: string;
  readonly bytes: number;
  /** Short-lived signed HTTPS URL the routine may GET. Never the file bytes. */
  readonly url: string;
}

/** One shared assistant: the payload names no bot. Instruction text is carried in `instructions`. */
export interface RelayJobPayload {
  readonly instructions: string;
  readonly protocol: 'rocket-relay/1';
  readonly job_id: string;
  readonly attempt: number;
  readonly correlation_id: string;
  readonly task: string;
  readonly context: string;
  readonly inputs: readonly { attachment_id: string; mime: string; bytes: number; url: string }[];
  readonly callback_url: string;
  readonly limits: { readonly read_draft_only: true; readonly denied_sources: readonly string[] };
  /** Optional upload slots for files the bot returns (attachments). Omitted when there are none. */
  readonly returns?: readonly RelayReturnRef[];
}

export interface RelayReturnRef {
  readonly attachment_id: string;
  readonly upload_url: string;
  readonly upload_token: string;
  readonly expires_at: string;
  /** The owner file this return is an edit of, when known. */
  readonly derived_from?: string;
}

export const RELAY_CONTEXT_MAX_CHARS = 6_000;
export const RELAY_TURN_MAX_CHARS = 1_200;

function clip(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

/**
 * Build the context block from earlier turns, newest kept first, then shown oldest first.
 * Turns whose text was purged by retention arrive with null text and are marked, not invented.
 */
export function buildCarriedContext(
  turns: readonly RelayContextTurn[],
  maxChars = RELAY_CONTEXT_MAX_CHARS,
): { context: string; included: string[] } {
  const blocks: string[] = [];
  const included: string[] = [];
  let room = maxChars;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const t = turns[i]!;
    if (!t.owner && !t.rocket) continue;
    const block =
      'Owner: ' +
      (t.owner ? clip(t.owner, RELAY_TURN_MAX_CHARS) : '(not retained)') +
      '\nRocket: ' +
      (t.rocket ? clip(t.rocket, RELAY_TURN_MAX_CHARS) : '(no answer recorded)');
    if (block.length + 2 > room) break;
    blocks.unshift(block);
    included.unshift(t.requestId);
    room -= block.length + 2;
  }
  return { context: blocks.join('\n\n'), included };
}

export function buildJobPayload(input: {
  jobId: string;
  attempt: number;
  task: string;
  turns: readonly RelayContextTurn[];
  inputs?: readonly RelayInputRef[];
  callbackUrl: string;
  instructions?: string;
  returns?: readonly RelayReturnRef[];
}): { payload: RelayJobPayload; includedContext: string[] } {
  const carried = buildCarriedContext(input.turns);
  return {
    includedContext: carried.included,
    payload: {
      protocol: 'rocket-relay/1',
      job_id: input.jobId,
      attempt: input.attempt,
      correlation_id: input.jobId + '.' + input.attempt,
      task: input.task,
      instructions: input.instructions ?? '',
      context: carried.context,
      inputs: (input.inputs ?? []).map((r) => ({
        attachment_id: r.attachmentId,
        mime: r.mime,
        bytes: r.bytes,
        url: r.url,
      })),
      callback_url: input.callbackUrl,
      limits: {
        read_draft_only: true,
        denied_sources: ['craigslist', 'paragon', 'mls', 'facebook'],
      },
      ...(input.returns && input.returns.length > 0 ? { returns: input.returns } : {}),
    },
  };
}
