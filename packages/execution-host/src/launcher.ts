import { materializeSlotWorkspace, type LaunchResult } from '@aicaa/s2-action';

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
}

export interface ScenarioLaunch {
  (
    scenario: string,
    options: {
      readonly slotIndex?: number;
      readonly evidenceRoot?: string;
      readonly signal?: AbortSignal;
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
  const running = new Set<AbortController>();
  let stopped = false;
  return {
    calls,
    stop() {
      stopped = true;
      for (const controller of running) controller.abort();
    },
    async launch(request) {
      if (stopped) return { ok: false, effects: 0 };
      materializeSlotWorkspace(input.root, request.slotIndex, request.taskId);
      calls.push(request);
      if (input.launch && request.scenario) {
        const controller = new AbortController();
        running.add(controller);
        try {
          const result = await input.launch(request.scenario, {
            slotIndex: request.slotIndex,
            evidenceRoot: request.runDir,
            signal: controller.signal,
          });
          return { ok: result.ok, effects: result.effects };
        } finally {
          running.delete(controller);
        }
      }
      return { ok: true, effects: 0 };
    },
  };
}
