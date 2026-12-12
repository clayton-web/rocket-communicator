import { materializeSlotWorkspace, setForwardPause, type LaunchResult } from '@aicaa/s2-action';

export interface SlotLaunchRequest {
  readonly taskId: string;
  readonly slotIndex: number;
  readonly profileDir: string;
  readonly runDir: string;
  readonly uidStart: number;
  readonly uidCount: number;
  readonly scenario: string | null;
}

export interface SlotLaunchResult {
  readonly ok: boolean;
  readonly effects: number;
}

export interface SlotLauncher {
  launch(request: SlotLaunchRequest): Promise<SlotLaunchResult>;
  /** Ask in-flight scenarios to end. Shutdown calls this before it waits. */
  stop?(): void;
  /** Ask one in-flight scenario to end. Cancel calls this before it records the task. */
  abort?(taskId: string): void;
  /**
   * While true, every in-flight gate refuses consequential forwards. A
   * scenario whose gate cannot be told is aborted.
   */
  pauseForwards?(paused: boolean): void;
}

export interface ScenarioLaunch {
  (
    scenario: string,
    options: {
      readonly slotIndex?: number;
      readonly evidenceRoot?: string;
      readonly signal?: AbortSignal;
      readonly onRunDir?: (runDir: string) => void;
    },
  ): Promise<Pick<LaunchResult, 'ok' | 'effects'>>;
}

/**
 * Fresh profile directory for the slot, then the s2 launcher when a scenario
 * is named. Fixture mode passes a launch function that does not start a browser.
 */
export function createSlotLauncher(input: {
  readonly root: string;
  readonly launch?: ScenarioLaunch;
}): SlotLauncher & { readonly calls: SlotLaunchRequest[] } {
  const calls: SlotLaunchRequest[] = [];
  const running = new Map<string, AbortController>();
  const runDirs = new Map<string, string>();
  let stopped = false;
  let paused = false;
  function applyPause(taskId: string, runDir: string): void {
    if (!setForwardPause(runDir, paused) && paused) running.get(taskId)?.abort();
  }
  return {
    calls,
    stop() {
      stopped = true;
      for (const controller of running.values()) controller.abort();
    },
    abort(taskId: string) {
      running.get(taskId)?.abort();
    },
    pauseForwards(next: boolean) {
      if (next === paused) return;
      paused = next;
      for (const [taskId, runDir] of runDirs) applyPause(taskId, runDir);
    },
    async launch(request) {
      if (stopped) return { ok: false, effects: 0 };
      materializeSlotWorkspace(input.root, request.slotIndex, request.taskId);
      calls.push(request);
      if (input.launch && request.scenario) {
        const controller = new AbortController();
        running.set(request.taskId, controller);
        try {
          const result = await input.launch(request.scenario, {
            slotIndex: request.slotIndex,
            evidenceRoot: request.runDir,
            signal: controller.signal,
            onRunDir: (runDir) => {
              runDirs.set(request.taskId, runDir);
              if (paused) applyPause(request.taskId, runDir);
            },
          });
          return { ok: result.ok, effects: result.effects };
        } finally {
          if (running.get(request.taskId) === controller) running.delete(request.taskId);
          runDirs.delete(request.taskId);
        }
      }
      return { ok: true, effects: 0 };
    },
  };
}
