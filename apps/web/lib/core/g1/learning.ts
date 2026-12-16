import type { ConversationItem, ContextTurn } from '../ask';
import { ASK_CONTEXT_INTRO, OWNER_PREFIX, assembleAskPrompt } from '../ask';
import { STEP6_OBJECTIVE_CAP } from '../step6-queue';
import { selectFolders } from './policy';

/**
 * G1 operational learning, minimum mechanism. No separate subsystem: it reads the existing
 * conversation history (core_request plus queued text and step6_answer notes), counts what was
 * observed, and builds one read-only review prompt with the existing ask assembly. The review
 * answer is an ordinary ask answer in the owner's conversation. Nothing is learned or changed
 * automatically; the owner decides on every recommendation.
 */

/** Flag. Off unless the server sets CORE_G1_LEARNING=true. */
export function isG1LearningEnabled(): boolean {
  return process.env.CORE_G1_LEARNING === 'true';
}

export const G1_REVIEW_EVERY_TASKS = 10;
export const G1_REVIEW_MAX_TASKS = 20;

export type G1RouteLabel = 'assistant' | 'core_explains' | 'approval_flow' | 'unknown';

export interface ObservedTask {
  readonly requestId: string;
  readonly at: string;
  readonly message: string | null;
  readonly answer: string | null;
  readonly status: string;
  readonly route: G1RouteLabel;
}

/** Route recorded in CoreExecution.contextRefs for G1 turns; 'unknown' for older turns. */
export function routeFromRefs(refs: unknown): G1RouteLabel {
  const r = (refs as { g1Route?: unknown } | null)?.g1Route;
  return r === 'assistant' || r === 'core_explains' || r === 'approval_flow' ? r : 'unknown';
}

/** Conversation items (owner's thread reads) to observed tasks. Only ask turns count. */
export function observedFromItems(
  items: readonly ConversationItem[],
  routes: ReadonlyMap<string, G1RouteLabel> = new Map(),
): ObservedTask[] {
  return items
    .filter((i) => i.kind === 'ask')
    .map((i) => ({
      requestId: i.requestId,
      at: i.createdAt,
      message: i.textRetained ? i.message : null,
      answer: i.textRetained ? i.answer : null,
      status: i.status,
      route: routes.get(i.requestId) ?? 'unknown',
    }));
}

const CORRECTION =
  /\b(no,? (that|this)|not (what|right|correct)|wrong|instead|redo|again|change (it|that)|make it|i (said|meant|asked))\b/i;
const CLARIFY =
  /\b(which|do you mean|could you (tell|specify|clarify)|please (provide|send|specify)|i need)\b[^?]*\?/i;

export interface ObservationSummary {
  readonly tasks: number;
  readonly completed: number;
  readonly failedOrTimedOut: number;
  readonly correctedByOwner: number;
  readonly clarificationsAsked: number;
  readonly restrictedRedirects: number;
  readonly approvalGated: number;
  readonly byFolder: Readonly<Record<string, number>>;
}

/** Counts only, no owner text. Corrections are the next owner message after an answer. */
export function summarizeObservations(tasks: readonly ObservedTask[]): ObservationSummary {
  const byFolder: Record<string, number> = {
    'rental-services': 0,
    documents: 0,
    administration: 0,
  };
  let completed = 0;
  let failed = 0;
  let corrected = 0;
  let clarifications = 0;
  let restricted = 0;
  let gated = 0;
  // tasks newest first, as conversation reads return them
  tasks.forEach((t, i) => {
    if (t.status === 'completed') completed += 1;
    if (t.status === 'failed' || t.status === 'timed_out') failed += 1;
    if (t.route === 'core_explains') restricted += 1;
    if (t.route === 'approval_flow') gated += 1;
    if (t.answer && CLARIFY.test(t.answer)) clarifications += 1;
    const older = tasks[i + 1];
    if (older && t.message && CORRECTION.test(t.message)) corrected += 1;
    for (const f of selectFolders(t.message ?? '')) byFolder[f] = (byFolder[f] ?? 0) + 1;
  });
  return {
    tasks: tasks.length,
    completed,
    failedOrTimedOut: failed,
    correctedByOwner: corrected,
    clarificationsAsked: clarifications,
    restrictedRedirects: restricted,
    approvalGated: gated,
    byFolder,
  };
}

/** A review is due once N new tasks have finished since the last review. */
export function reviewDue(tasksSinceLastReview: number, every = G1_REVIEW_EVERY_TASKS): boolean {
  return tasksSinceLastReview >= every;
}

export function summaryLine(s: ObservationSummary): string {
  return (
    [
      'Observed ' + s.tasks + ' tasks',
      'completed ' + s.completed,
      'failed/timed out ' + s.failedOrTimedOut,
      'owner corrections ' + s.correctedByOwner,
      'clarifications asked ' + s.clarificationsAsked,
      'restricted-source redirects ' + s.restrictedRedirects,
      'approval-gated ' + s.approvalGated,
      'folders rental ' +
        (s.byFolder['rental-services'] ?? 0) +
        ', documents ' +
        (s.byFolder.documents ?? 0) +
        ', admin ' +
        (s.byFolder.administration ?? 0),
    ].join('; ') + '.'
  );
}

export const G1_REVIEW_REQUEST =
  'Review the recent tasks below. Write three short parts: (1) what went well or needed correction; ' +
  '(2) up to three specific questions about my workflow, asked only where the answer would change how you work; ' +
  '(3) up to three recommendations for using Grok Bots or the instruction folders better, each with the evidence. ' +
  'Suggest only; do not change any instruction or bot yourself.';

/**
 * One review prompt inside the fixed ask cap: the review request, the counts, then recent
 * tasks quoted oldest first while they fit (reusing assembleAskPrompt's context rules).
 */
export function buildReviewPrompt(tasks: readonly ObservedTask[]): {
  prompt: string;
  included: string[];
} {
  const recent: ContextTurn[] = tasks
    .slice(0, G1_REVIEW_MAX_TASKS)
    .map((t) => ({ requestId: t.requestId, message: t.message, answer: t.answer }));
  const head = G1_REVIEW_REQUEST + '\n\n' + summaryLine(summarizeObservations(tasks));
  const built = assembleAskPrompt(head, recent);
  return {
    prompt: built.prompt
      .replace(OWNER_PREFIX + G1_REVIEW_REQUEST, 'Review request:\n' + G1_REVIEW_REQUEST)
      .replace(ASK_CONTEXT_INTRO, '\n\nRecent tasks, oldest first (context only):\n')
      .slice(0, STEP6_OBJECTIVE_CAP),
    included: built.included,
  };
}
