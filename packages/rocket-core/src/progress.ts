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

function evidenceChanged(previous: ProgressSignals, next: ProgressSignals): boolean {
  if (next.url !== previous.url) return true;
  if (next.domText !== previous.domText) return true;
  if (next.extractedData !== previous.extractedData) return true;
  const seen = new Set(previous.networkResponseIds);
  return next.networkResponseIds.some((id) => !seen.has(id));
}

function pending(signals: ProgressSignals): boolean {
  return signals.pendingNetwork || signals.loadingIndicator || signals.explicitWait;
}

function sameAction(left: ProgressAction, right: ProgressAction): boolean {
  return (
    left.type === right.type && left.target === right.target && left.arguments === right.arguments
  );
}

/**
 * `baseline` is the observation before the first step.
 * Pending network, a loading indicator, or an explicit wait is excluded from both stop rules.
 */
export function progressDecision(
  baseline: ProgressSignals,
  steps: readonly ProgressStep[],
): ProgressStop {
  let previous = baseline;
  let stall = 0;
  let repeats = 0;
  let lastAction: ProgressAction | null = null;
  for (const step of steps) {
    const changed = evidenceChanged(previous, step.signals);
    previous = step.signals;
    if (changed) {
      stall = 0;
      repeats = 0;
      lastAction = null;
      continue;
    }
    if (pending(step.signals)) continue;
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
