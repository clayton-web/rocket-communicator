import { mkdirSync } from 'node:fs';

import { slotWorkspacePaths } from '@aicaa/rocket-core';

import type { SlotLauncher, SlotLaunchRequest } from '../src/launcher.js';

/** A scripted test fixture, not a browser or network executor. */
export function createSlotLauncher(input: {
  readonly root: string;
}): SlotLauncher & { readonly calls: SlotLaunchRequest[] } {
  const calls: SlotLaunchRequest[] = [];
  let stopped = false;
  return {
    calls,
    stop() {
      stopped = true;
    },
    async launch(request) {
      if (stopped || request.scenario !== null) return { ok: false, effects: 0 };
      const paths = slotWorkspacePaths(input.root, request.slotIndex, request.taskId);
      mkdirSync(paths.profileDir, { recursive: true, mode: 0o700 });
      mkdirSync(paths.runDir, { recursive: true, mode: 0o700 });
      calls.push(request);
      return { ok: true, effects: 0 };
    },
  };
}
