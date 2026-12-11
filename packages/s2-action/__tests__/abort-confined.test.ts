import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { abortConfined, spawnConfined } from '../src/launch.js';

/**
 * These start a real user namespace. This VM has no newuidmap, so they skip
 * here. The S2 isolation job has newuidmap and runs them.
 */
function tool(name: string): boolean {
  try {
    execFileSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const canConfine = tool('unshare') && tool('newuidmap') && tool('newgidmap');

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function childrenOf(pid: number | undefined): string {
  if (!pid) return '';
  try {
    return execFileSync('ps', ['--ppid', String(pid), '-o', 'pid='], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function script(body: string): string {
  return [
    'go="$1"',
    'marker="$2"',
    'while [ ! -f "$go" ]; do sleep 0.05; done',
    body,
    'echo READY > "$marker.ready"',
    'while true; do sleep 30 & wait || true; done',
  ].join('\n');
}

async function until(file: string): Promise<void> {
  const started = Date.now();
  while (!existsSync(file)) {
    if (Date.now() - started > 5_000) throw new Error(`timed out waiting for ${file}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function launch(
  trap: string,
  dir: string,
): {
  child: ReturnType<typeof spawnConfined>['child'];
  innerPid: number;
  marker: string;
} {
  const go = path.join(dir, 'go');
  const marker = path.join(dir, 'marker');
  const { child, innerPid } = spawnConfined('bash', ['-c', script(trap), 'bash', go, marker]);
  child.stdout?.resume();
  child.stderr?.resume();
  writeFileSync(go, '1');
  return { child, innerPid, marker };
}

describe('confined abort', () => {
  it.skipIf(!canConfine)(
    'delivers SIGTERM and the child exits inside the grace period',
    async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 's2-abort-'));
      const grace = 5_000;
      try {
        const { child, innerPid, marker } = launch(
          `trap 'echo CHILD_GOT_TERM > "$marker"; exit 0' TERM`,
          dir,
        );
        expect(innerPid).not.toBe(child.pid);
        await until(`${marker}.ready`);
        const started = Date.now();
        abortConfined(child, innerPid, grace);
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
        expect(Date.now() - started).toBeLessThan(grace);
        expect(readFileSync(marker, 'utf8')).toContain('CHILD_GOT_TERM');
        expect(alive(child.pid)).toBe(false);
        expect(alive(innerPid)).toBe(false);
        expect(childrenOf(child.pid)).toBe('');
        expect(childrenOf(innerPid)).toBe('');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!canConfine)(
    'SIGKILLs a child that ignores SIGTERM after the grace period',
    async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 's2-abort-'));
      const grace = 2_000;
      try {
        const { child, innerPid, marker } = launch(`trap 'echo IGNORED >> "$marker"' TERM`, dir);
        await until(`${marker}.ready`);
        const started = Date.now();
        abortConfined(child, innerPid, grace);
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(alive(innerPid)).toBe(true);
        expect(readFileSync(marker, 'utf8')).toContain('IGNORED');
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
        const elapsed = Date.now() - started;
        expect(elapsed).toBeGreaterThanOrEqual(grace - 250);
        expect(elapsed).toBeLessThan(grace + 3_000);
        expect(alive(child.pid)).toBe(false);
        expect(alive(innerPid)).toBe(false);
        expect(childrenOf(child.pid)).toBe('');
        expect(childrenOf(innerPid)).toBe('');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
