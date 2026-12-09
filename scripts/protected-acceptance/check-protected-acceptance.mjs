#!/usr/bin/env node
/**
 * SHA-256 check for protected acceptance tests.
 *
 * The list lives in this file. It starts empty because those tests are not
 * in the repository yet. There is no separate registry file.
 *
 *   node scripts/protected-acceptance/check-protected-acceptance.mjs
 *   node scripts/protected-acceptance/check-protected-acceptance.mjs --self-test
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');

/**
 * Repository-relative paths and the sha256 of their current bytes.
 * @type {readonly { path: string, sha256: string }[]}
 */
export const PROTECTED_ACCEPTANCE_FILES = [];

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * @param {string} root
 * @param {readonly { path: string, sha256: string }[]} entries
 */
export function checkProtectedFiles(root, entries) {
  const failures = [];
  for (const entry of entries) {
    const fullPath = path.join(root, entry.path);
    let actual;
    try {
      actual = sha256(readFileSync(fullPath));
    } catch (error) {
      failures.push({
        path: entry.path,
        reason: 'unreadable',
        detail: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (actual !== entry.sha256) {
      failures.push({
        path: entry.path,
        reason: 'mismatch',
        expected: entry.sha256,
        actual,
      });
    }
  }
  return failures;
}

function report(failures, listed) {
  if (failures.length === 0) {
    console.log(`protected acceptance: ${listed} file(s) matched`);
    return 0;
  }
  for (const failure of failures) {
    const detail =
      failure.reason === 'mismatch'
        ? ` expected ${failure.expected} actual ${failure.actual}`
        : ` ${failure.detail}`;
    console.error(`protected acceptance failed: ${failure.path} ${failure.reason}${detail}`);
  }
  return 1;
}

/** Proves an unmodified listed file passes and a modified copy fails. */
export function selfTest() {
  const fixtureName = 'negative-fixture.txt';
  const original = readFileSync(path.join(scriptDir, '__tests__', fixtureName));
  const hash = sha256(original);
  const dir = mkdtempSync(path.join(tmpdir(), 'protected-acceptance-'));
  try {
    const listed = path.join(dir, fixtureName);
    writeFileSync(listed, original);
    const unmodified = checkProtectedFiles(dir, [{ path: fixtureName, sha256: hash }]);
    if (unmodified.length !== 0) {
      console.error('self-test: unmodified fixture was rejected');
      return 1;
    }
    writeFileSync(listed, Buffer.concat([original, Buffer.from('\nmodified\n')]));
    const modified = checkProtectedFiles(dir, [{ path: fixtureName, sha256: hash }]);
    if (modified.length !== 1 || modified[0].reason !== 'mismatch') {
      console.error('self-test: modified fixture was not rejected');
      return 1;
    }
    console.log('protected acceptance self-test: unmodified passed, modified failed');
    return 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const isDirect =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirect) {
  const code = process.argv.includes('--self-test')
    ? selfTest()
    : report(
        checkProtectedFiles(repoRoot, PROTECTED_ACCEPTANCE_FILES),
        PROTECTED_ACCEPTANCE_FILES.length,
      );
  process.exit(code);
}
