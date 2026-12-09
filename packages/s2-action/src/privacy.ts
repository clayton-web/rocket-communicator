import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set([
  'control',
  'executor',
  'actions',
  'inbox',
  'private',
  'owner',
  'certs',
  'node_modules',
  'stage',
]);

function skipFile(relative: string): boolean {
  const parts = relative.split(path.sep);
  if (parts.some((part) => SKIP_DIRS.has(part))) return true;
  if (relative.endsWith('.body') || relative.endsWith('.key')) return true;
  return false;
}

/** Return public files that contain a captured secret. Hashes and signatures are not secrets. */
export function privacyViolations(runDir: string, secrets: readonly string[]): string[] {
  const needles = secrets.filter((secret) => secret.length >= 8);
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const relative = path.relative(runDir, full);
      if (skipFile(relative)) continue;
      const stat = statSync(full);
      if (stat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!stat.isFile() || stat.size > 1024 * 1024) continue;
      const text = readFileSync(full);
      for (const needle of needles) {
        if (text.includes(Buffer.from(needle))) hits.push(`${relative}:${needle.slice(0, 12)}`);
      }
    }
  };
  walk(runDir);
  return hits;
}
