#!/usr/bin/env node
/**
 * Local gate before a push.
 *
 * Runs format, lint, the web-test typecheck, the web build, the unit suites,
 * and the decision-register commands. Runs pnpm test:db only when a database
 * URL is already in the environment.
 */
import { spawnSync } from 'node:child_process';

const databaseUrl =
  process.env.DATABASE_URL ||
  process.env.AICAA_LOCAL_DATABASE_URL ||
  process.env.AICAA_PG_CONCURRENCY_URL ||
  '';

const steps = [
  ['pnpm', ['format:check']],
  ['pnpm', ['lint']],
  ['pnpm', ['typecheck:web:tests']],
  ['pnpm', ['build:web']],
  ['pnpm', ['test:web']],
  ['pnpm', ['test:domain']],
  ['pnpm', ['test:contracts']],
  ['pnpm', ['test:ai']],
  ['pnpm', ['test:db']],
  ['pnpm', ['docs:decisions:verify']],
  ['pnpm', ['docs:decisions:test']],
];

/** @type {{ name: string, status: string }[]} */
const summary = [];

function record(name, status) {
  summary.push({ name, status });
  console.log(`verify:prepush ${status}: ${name}`);
}

const skipTestDb =
  'skip test:db: no database URL is set (DATABASE_URL, AICAA_LOCAL_DATABASE_URL, or AICAA_PG_CONCURRENCY_URL)';

let failed = false;
for (const [command, args] of steps) {
  const name = [command, ...args].join(' ');
  if (args[0] === 'test:db' && !databaseUrl) {
    console.log(skipTestDb);
    record(name, 'skipped');
    continue;
  }
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status === 0) {
    record(name, 'passed');
    continue;
  }
  record(name, `failed (${result.status ?? 'signal'})`);
  failed = true;
  break;
}

console.log('');
console.log('verify:prepush summary');
for (const item of summary) {
  console.log(`  ${item.status}: ${item.name}`);
}

process.exit(failed ? 1 : 0);
