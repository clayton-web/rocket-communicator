import { createPublicKey } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { launchScenario } from '@aicaa/s2-action';
import { describe, expect, it } from 'vitest';

import { importS2RunDirectory } from '../src/core/s2-history-import.js';
import { listS2ActionHistory, s2ChainIntact } from '../src/core/s2-history.js';
import { createTestDatabase } from '../src/testing.js';

const BODY = 'field=s2-secret-body-value';
const COOKIE = 'sid=s2-secret-cookie-v1';

function enrolledSpki(runDir: string): string {
  const pem = readFileSync(`${runDir}/owner/pub.pem`, 'utf8');
  const der = createPublicKey(pem).export({ type: 'spki', format: 'der' });
  const spki = Buffer.isBuffer(der) ? der : Buffer.from(der);
  return spki.toString('base64');
}

describe('S2 harness history import', () => {
  it('imports an authorized harness run', async () => {
    const launched = await launchScenario('authorized', { retainRunDir: true });
    expect(launched.error, JSON.stringify(launched)).toBeUndefined();
    expect(launched.ok).toBe(true);
    const runDir = launched.runDir;
    expect(runDir).toBeTruthy();
    if (!runDir) return;
    const db = await createTestDatabase();
    try {
      const imported = await importS2RunDirectory(db.prisma, {
        organizationId: 'org-harness',
        runDir,
        enrolledSignerSpki: enrolledSpki(runDir),
      });
      expect(imported.verification.ok).toBe(true);
      const rows = await listS2ActionHistory(db.prisma, 'org-harness', imported.actionId);
      expect(s2ChainIntact(rows)).toBe(true);
      expect(rows.map((row) => row.kind)).toEqual(
        expect.arrayContaining([
          'approval',
          'action_prepared',
          'ticket_issued',
          'gate_dispatch',
          'ticket_consumed',
          'verification',
        ]),
      );
      expect(rows.find((row) => row.kind === 'verification')?.decision).toBe('matched');
      const dumped = JSON.stringify(rows);
      expect(dumped).not.toContain(BODY);
      expect(dumped).not.toContain(COOKIE);
      expect(dumped).not.toContain('BEGIN PRIVATE KEY');
    } finally {
      rmSync(runDir, { recursive: true, force: true });
      await db.close();
    }
  });
});
