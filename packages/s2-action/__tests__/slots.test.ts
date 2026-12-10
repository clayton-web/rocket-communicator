import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { proveCrossSlotIsolation, SLOT_UID_SPAN, slotHostStart } from '../src/slots.js';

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
