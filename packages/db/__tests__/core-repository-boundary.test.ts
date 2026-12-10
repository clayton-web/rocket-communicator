import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

function filesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...filesUnder(full));
    } else if (entry.name.endsWith('.ts')) {
      found.push(full);
    }
  }
  return found;
}

describe('only Core repositories touch core tables', () => {
  it('keeps prisma core delegates inside packages/db/src/core', () => {
    const offenders: string[] = [];
    for (const file of filesUnder(srcRoot)) {
      const relative = path.relative(srcRoot, file);
      if (relative.startsWith(`core${path.sep}`) || relative.startsWith(`generated${path.sep}`)) {
        continue;
      }
      if (relative === 'index.ts' || relative === 'runtime.ts') {
        continue;
      }
      const text = fs.readFileSync(file, 'utf8');
      if (
        text.includes('.coreRequest') ||
        text.includes('.coreExecution') ||
        text.includes('.coreUsageRecord') ||
        text.includes('.coreAuditEvent') ||
        text.includes('.coreApproval') ||
        text.includes('"core_request"') ||
        text.includes('"core_execution"') ||
        text.includes('"core_usage_record"') ||
        text.includes('"core_audit_event"') ||
        text.includes('"core_approval"') ||
        text.includes('.coreActionEvent') ||
        text.includes('"core_action_event"')
      ) {
        offenders.push(relative);
      }
    }
    expect(offenders).toEqual([]);
  });
});
