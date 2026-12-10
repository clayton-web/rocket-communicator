import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { subordinateUidBlock } from '@aicaa/rocket-core';
import { materializeSlotWorkspace, workspaceEntries } from '../src/slot-workspace.js';

describe('slot workspace', () => {
  it('creates a fresh empty profile and run directory per task', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-slot-'));
    const first = materializeSlotWorkspace(root, 0, 'task-a');
    writeFileSync(path.join(first.profileDir, 'cookie'), 'a');
    const second = materializeSlotWorkspace(root, 0, 'task-b');
    expect(second.profileDir).not.toBe(first.profileDir);
    expect(second.runDir).not.toBe(first.runDir);
    expect(workspaceEntries(second.profileDir)).toEqual([]);
    expect(workspaceEntries(second.runDir)).toEqual([]);
    expect(workspaceEntries(first.profileDir)).toEqual(['cookie']);
  });

  it('assigns disjoint subordinate uid blocks inside a 64-id range', () => {
    const blocks = [0, 1, 2].map((slot) => subordinateUidBlock(slot, 1_000, 64));
    const ids = blocks.flatMap((block) =>
      Array.from({ length: block.count }, (_, offset) => block.hostStart + offset),
    );
    expect(new Set(ids).size).toBe(48);
    expect(blocks[0]?.hostStart).toBe(1_001);
    expect(blocks[1]?.hostStart).toBe(1_017);
    expect(blocks[2]?.hostStart).toBe(1_033);
  });
});
