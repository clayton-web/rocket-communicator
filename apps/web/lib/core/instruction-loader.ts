import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  capabilityInstructionText,
  extractRegisterInstruction,
  type InstructionSourceId,
} from '@/lib/core/rules';

const registerPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../docs/rocket-core/DECISION_REGISTER.md',
);

export function loadInstructionText(id: InstructionSourceId): string | null {
  if (id === 'PS-R' || id === 'CA-0') {
    try {
      const markdown = readFileSync(registerPath, 'utf8');
      return extractRegisterInstruction(markdown, id);
    } catch {
      return null;
    }
  }
  return capabilityInstructionText(id);
}
