import { redactDiagnostic } from './classify-request.js';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

export function stopFile(dir: string): string {
  return path.join(dir, 'STOP');
}

/** Append-only. An existing marker is left untouched. */
export function writeStop(dir: string, reason: string): void {
  try {
    writeFileSync(stopFile(dir), `security ${redactDiagnostic(reason)}\n`, {
      flag: 'wx',
      mode: 0o644,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}
