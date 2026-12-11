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
}

export interface ScenarioLaunch {
  (
    scenario: string,
    options: { readonly slotIndex?: number; readonly evidenceRoot?: string },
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
  return {
    calls,
    async launch(request) {
      materializeSlotWorkspace(input.root, request.slotIndex, request.taskId);
      calls.push(request);
      if (input.launch && request.scenario) {
        const result = await input.launch(request.scenario, {
          slotIndex: request.slotIndex,
          evidenceRoot: request.runDir,
        });
        return { ok: result.ok, effects: result.effects };
      }
      return { ok: true, effects: 0 };
    },
  };
}
