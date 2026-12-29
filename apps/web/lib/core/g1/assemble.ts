import { ASK_CONTEXT_INTRO, ASK_CONTEXT_TURNS, OWNER_PREFIX, type ContextTurn } from '../ask';
import { STEP6_G1_OBJECTIVE_MAX, STEP6_OBJECTIVE_CAP } from '../step6-queue';
import { selectInstructions } from './folders';
import { routeTurn, type RouteDecision } from './policy';

/** Server-side G1 flag. Off unless the process explicitly sets CORE_G1_UNIFIED=true. */
export function isG1UnifiedEnabled(): boolean {
  return process.env.CORE_G1_UNIFIED === 'true';
}

/**
 * G1 objective cap. 2,000 by default (the deployed worker clips there). CORE_G1_OBJECTIVE_CAP may
 * raise it to at most 3,000, only after the worker build with MAX_OBJECTIVE_CHARS 3,000 is running.
 */
export function g1ObjectiveCap(): number {
  const raw = Number(process.env.CORE_G1_OBJECTIVE_CAP ?? '');
  if (!Number.isInteger(raw)) return STEP6_OBJECTIVE_CAP;
  if (raw < STEP6_OBJECTIVE_CAP || raw > STEP6_G1_OBJECTIVE_MAX) return STEP6_OBJECTIVE_CAP;
  return raw;
}

/** Most of the objective that folder excerpts may use. */
export const G1_INSTRUCTION_BUDGET = 900;
/** Earlier turns G1 looks at; it still includes at most ASK_CONTEXT_TURNS (6) of them. */
export const G1_CONTEXT_CANDIDATES = 10;
/** Room kept for the newest earlier turn before excerpts are chosen. */
export const G1_NEWEST_RESERVE = 700;
/** Clips tried in order (owner message chars, answer chars), scaled with the cap. */
function clipsFor(cap: number, newest: boolean): ReadonlyArray<readonly [number, number]> {
  const k = cap / STEP6_OBJECTIVE_CAP;
  return newest
    ? [
        [300, Math.round(900 * k)],
        [300, 600],
        [200, 300],
      ]
    : [
        [300, Math.round(600 * k)],
        [150, 300],
      ];
}
/** Turns with no relevance are carried only if they are this recent (the immediate thread). */
export const G1_ALWAYS_RECENT = 2;

const STOP = new Set(
  'the and for with this that from your what have will would could should please about into them they than then just also more some only make want need write draft find'.split(
    ' ',
  ),
);
const FACT = /\$\s?\d|\b\d{3,}\b|\bagreed?\b|\bdecided\b|\bconfirm(ed)?\b/i;

function words(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z0-9$][a-z0-9$'-]{2,}/g) ?? []).filter((w) => !STOP.has(w)),
  );
}

function clip(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) + '…' : trimmed;
}

function block(turn: ContextTurn, ownerMax: number, answerMax: number): string {
  const owner = turn.message ? clip(turn.message, ownerMax) : '(not retained)';
  const answer = turn.answer ? clip(turn.answer, answerMax) : '(no answer recorded)';
  return 'Owner: ' + owner + '\nRocket: ' + answer;
}

/** Relevance of an earlier turn to the new message: shared words, plus one for a stated fact. */
export function relevance(message: string, turn: ContextTurn): number {
  const want = words(message);
  const have = words((turn.message ?? '') + ' ' + (turn.answer ?? ''));
  let score = 0;
  for (const w of want) if (have.has(w)) score += 1;
  if (FACT.test(turn.answer ?? '') || FACT.test(turn.message ?? '')) score += 1;
  return score;
}

export interface G1AskAssembly {
  readonly prompt: string;
  readonly included: string[];
  readonly decision: RouteDecision;
  readonly sections: readonly string[];
  readonly dropped: readonly string[];
  readonly cap: number;
  readonly learnedIncluded: boolean;
}

/**
 * One shared assistant, efficient assembly inside a fixed cap:
 * 1. owner message first (digest recovery unchanged);
 * 2. room reserved for the newest earlier turn;
 * 3. relevant folder excerpts (limits first) within the rest of G1_INSTRUCTION_BUDGET;
 * 4. the newest turn, then the most relevant other turns from up to 10 candidates, at most 6,
 *    each tried at a shorter clip before it is skipped; unrelated older turns are left out;
 *    shown oldest first.
 */
export function assembleG1AskPrompt(
  message: string,
  recent: readonly ContextTurn[],
  cap: number = g1ObjectiveCap(),
  learnedBlock = '',
  learnedNotice = '',
): G1AskAssembly {
  const decision = routeTurn(message);
  const folders = decision.route === 'assistant' ? decision.folders : [];
  const head = OWNER_PREFIX + message;
  let room = cap - head.length;

  const candidates = recent
    .slice(0, G1_CONTEXT_CANDIDATES)
    .map((turn, index) => ({ turn, index }))
    .filter(({ turn }) => Boolean(turn.message || turn.answer));
  const newest = candidates[0];
  const reserve = newest
    ? Math.min(block(newest.turn, 300, 900).length, G1_NEWEST_RESERVE) + ASK_CONTEXT_INTRO.length
    : 0;
  const budget = Math.max(0, Math.min(G1_INSTRUCTION_BUDGET, room - reserve));
  const selected = selectInstructions(message, decision, folders, budget);
  room -= selected.block.length;
  let learned = learnedBlock && learnedBlock.length <= room ? learnedBlock : '';
  if (learned) room -= learned.length;
  let notice = learnedNotice && learnedNotice.length <= room ? learnedNotice : '';
  if (learnedNotice && !notice && learned) {
    room += learned.length;
    learned = '';
    notice = learnedNotice.length <= room ? learnedNotice : '';
  }
  const learnedIncluded = learned.length > 0;
  if (notice) room -= notice.length;

  let ctxRoom = room - ASK_CONTEXT_INTRO.length;
  const picks: Array<{ index: number; id: string; text: string }> = [];
  const tryAdd = (
    c: { turn: ContextTurn; index: number },
    clips: ReadonlyArray<readonly [number, number]>,
  ) => {
    for (const [o, r] of clips) {
      const text = block(c.turn, o, r);
      const cost = text.length + (picks.length > 0 ? 1 : 0);
      if (cost <= ctxRoom) {
        picks.push({ index: c.index, id: c.turn.requestId, text });
        ctxRoom -= cost;
        return;
      }
    }
  };
  if (newest) tryAdd(newest, clipsFor(cap, true));
  const others = candidates
    .slice(1)
    .map((c) => ({ ...c, score: relevance(message, c.turn) }))
    .sort((x, y) => y.score - x.score || x.index - y.index);
  for (const c of others) {
    if (picks.length >= ASK_CONTEXT_TURNS) break;
    if (c.score === 0 && c.index >= G1_ALWAYS_RECENT) continue;
    tryAdd(c, clipsFor(cap, false));
  }
  picks.sort((x, y) => y.index - x.index);

  const context = picks.length > 0 ? ASK_CONTEXT_INTRO + picks.map((p) => p.text).join('\n') : '';
  return {
    prompt: head + selected.block + learned + notice + context,
    included: picks.map((p) => p.id),
    decision,
    sections: selected.sections,
    dropped: selected.dropped,
    learnedIncluded,
    cap,
  };
}

/** Audit summary with no owner text: route, folders, capabilities, effort, excerpt ids. */
export function g1AuditNote(a: G1AskAssembly): string {
  const d = a.decision;
  const parts = ['G1 unified: route ' + d.route];
  if (d.route === 'assistant') {
    parts.push('folders ' + (d.folders.join(',') || 'none'));
    parts.push('capabilities ' + d.capabilities.join(','));
    parts.push('effort ' + d.effort);
  } else {
    parts.push('reason ' + d.reason);
  }
  parts.push('excerpts ' + (a.sections.join(',') || 'none'));
  if (a.dropped.length > 0) parts.push('dropped ' + a.dropped.join(','));
  parts.push('cap ' + a.cap);
  return parts.join('; ') + '.';
}
