import { mkdirSync, readdirSync } from 'node:fs';

import { slotWorkspacePaths } from '@aicaa/rocket-core';

/** Create the fresh profile and run directory for one task on one slot. */
export function materializeSlotWorkspace(
  root: string,
  slot: number,
  taskId: string,
): { profileDir: string; runDir: string } {
  const paths = slotWorkspacePaths(root, slot, taskId);
  mkdirSync(paths.profileDir, { recursive: true, mode: 0o700 });
  mkdirSync(paths.runDir, { recursive: true, mode: 0o700 });
  return paths;
}

export function workspaceEntries(dir: string): string[] {
  return readdirSync(dir);
}
