/**
 * No-progress detection (package §7.2 R2).
 * A stated sub-goal is recorded on the signal so callers can show it changed,
 * and it is not a progress signal. Director clarification 2.
 */

export interface ProgressSignals {
  readonly url: string | null;
  readonly domText: string | null;
  readonly networkResponseIds: readonly string[];
  readonly extractedData: string | null;
  readonly statedSubGoal: string | null;
  readonly pendingNetwork: boolean;
  readonly loadingIndicator: boolean;
  readonly explicitWait: boolean;
}

export interface ProgressAction {
  readonly type: string;
  readonly target: string;
  readonly arguments: string;
}

export interface ProgressStep {
  readonly action: ProgressAction | null;
  readonly signals: ProgressSignals;
}

export type ProgressStop =
  | { readonly stop: false }
  | { readonly stop: true; readonly reason: 'repeated_action' | 'no_progress_steps' };

export const REPEATED_ACTION_LIMIT = 3;
export const NO_PROGRESS_STEP_LIMIT = 8;

export function blankSignals(): ProgressSignals {
  return {
    url: null,
    domText: null,
    networkResponseIds: [],
    extractedData: null,
    statedSubGoal: null,
    pendingNetwork: false,
    loadingIndicator: false,
    explicitWait: false,
  };
}

/**
 * URL and extracted data are progress. A DOM string already seen is a toggle, not progress.
 * A new network response id alone is not progress: a click loop can mint one per click.
 */
export function signalsShowProgress(previous: ProgressSignals, next: ProgressSignals): boolean {
  const seen = new Set<string>();
  if (previous.domText !== null) seen.add(previous.domText);
  return evidenceChanged(previous, next, seen);
}

function evidenceChanged(
  previous: ProgressSignals,
  next: ProgressSignals,
  seenDom: ReadonlySet<string>,
): boolean {
  if (next.url !== previous.url) return true;
  if (next.extractedData !== previous.extractedData) return true;
  if (next.domText !== previous.domText) {
    if (next.domText !== null && seenDom.has(next.domText)) return false;
    return true;
  }
  return false;
}

/** A slow page waits. Background work has no action. A click with pendingNetwork stuck does not. */
function exempt(step: ProgressStep): boolean {
  if (step.signals.loadingIndicator || step.signals.explicitWait) return true;
  return step.signals.pendingNetwork && step.action === null;
}

function sameAction(left: ProgressAction, right: ProgressAction): boolean {
  return (
    left.type === right.type && left.target === right.target && left.arguments === right.arguments
  );
}

/**
 * `baseline` is the observation before the first step.
 * A loading indicator or an explicit wait is excluded. Pending network excludes only
 * a step with no action. A repeated action still counts when the only changes are
 * response ids, a DOM toggle, or pending network left true.
 * One shared observation does not clear the repeat count for that action.
 */
export function progressDecision(
  baseline: ProgressSignals,
  steps: readonly ProgressStep[],
): ProgressStop {
  let previous = baseline;
  const seenDom = new Set<string>();
  if (baseline.domText !== null) seenDom.add(baseline.domText);
  let stall = 0;
  let repeats = 0;
  let lastAction: ProgressAction | null = null;
  for (const step of steps) {
    const changed = evidenceChanged(previous, step.signals, seenDom);
    if (step.signals.domText !== null) seenDom.add(step.signals.domText);
    previous = step.signals;
    if (exempt(step)) {
      if (changed) {
        stall = 0;
        repeats = 0;
        lastAction = null;
      }
      continue;
    }
    if (changed) {
      stall = 0;
      repeats = 0;
      lastAction = null;
      continue;
    }
    stall += 1;
    if (step.action && lastAction && sameAction(step.action, lastAction)) {
      repeats += 1;
    } else if (step.action) {
      repeats = 1;
      lastAction = step.action;
    } else {
      repeats = 0;
      lastAction = null;
    }
    if (step.action && repeats >= REPEATED_ACTION_LIMIT) {
      return { stop: true, reason: 'repeated_action' };
    }
    if (stall >= NO_PROGRESS_STEP_LIMIT) {
      return { stop: true, reason: 'no_progress_steps' };
    }
  }
  return { stop: false };
}
