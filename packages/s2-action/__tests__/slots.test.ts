import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  identityMap,
  proveCrossSlotIsolation,
  SLOT_UID_SPAN,
  slotHostStart,
} from '../src/slots.js';
import { GUEST_SUBUID_COUNT } from '@aicaa/rocket-core';

describe('per-slot subordinate ids', () => {
  it('gives each slot a 16-id gid block in the same place as its uid block', () => {
    const users = { user: 'host', start: 100_000, count: GUEST_SUBUID_COUNT };
    const groups = { user: 'host', start: 200_000, count: GUEST_SUBUID_COUNT };
    const uid0 = identityMap(0, users);
    const gid0 = identityMap(0, groups);
    const uid1 = identityMap(1, users);
    const gid1 = identityMap(1, groups);
    expect(uid0).toEqual({ hostStart: 100_001, count: SLOT_UID_SPAN });
    expect(gid0).toEqual({ hostStart: 200_001, count: SLOT_UID_SPAN });
    expect(uid1.hostStart - uid0.hostStart).toBe(SLOT_UID_SPAN);
    expect(gid1.hostStart - gid0.hostStart).toBe(SLOT_UID_SPAN);
    expect(identityMap(2, users).hostStart).toBe(100_001 + 2 * SLOT_UID_SPAN);
    expect(identityMap(null, users)).toEqual({ hostStart: 100_001, count: 4 });
    expect(identityMap(null, groups).hostStart).not.toBe(identityMap(null, users).hostStart);
  });
});

describe('per-slot uid blocks', () => {
  it('keeps profiles and run directories unreadable across slots', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 's2-slot-'));
    try {
      const proof = await proveCrossSlotIsolation(root);
      expect(proof.blockB - proof.blockA).toBe(SLOT_UID_SPAN);
      expect(slotHostStart(1) - slotHostStart(0)).toBe(SLOT_UID_SPAN);
      expect(proof.profilesDistinct).toBe(true);
      expect(proof.runDirsDistinct).toBe(true);
      expect(proof.ownRun).toBe('READ:slot-a-run');
      expect(proof.ownProfile).toBe('READ:slot-a-profile');
      expect(proof.crossRun).toBe('EACCES');
      expect(proof.crossProfile).toBe('EACCES');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
