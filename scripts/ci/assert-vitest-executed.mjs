#!/usr/bin/env node
/**
 * Fail when a Vitest JSON report did not actually run its tests.
 *
 * Skipped suites still exit 0. The Chromium and `.pg` jobs use this so a
 * missing browser or an unset database URL cannot look like a green run.
 */
import { readFileSync } from 'node:fs';

const reportPath = process.argv[2];
if (!reportPath) {
  console.error('Usage: node scripts/ci/assert-vitest-executed.mjs <vitest-json-report>');
  process.exit(1);
}

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const total = report.numTotalTests ?? 0;
const passed = report.numPassedTests ?? 0;
const failed = report.numFailedTests ?? 0;
const pending = report.numPendingTests ?? 0;
const todo = report.numTodoTests ?? 0;

if (
  report.success !== true ||
  failed > 0 ||
  total < 1 ||
  pending > 0 ||
  todo > 0 ||
  passed !== total
) {
  console.error(
    `vitest report rejected: success=${report.success} total=${total} passed=${passed} failed=${failed} pending=${pending} todo=${todo}`,
  );
  process.exit(1);
}

console.log(`vitest executed ${passed} tests`);
