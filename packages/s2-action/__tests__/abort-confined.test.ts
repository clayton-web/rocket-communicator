import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

async function untilGone(pid: number, timeoutMs: number): Promise<number> {
  const started = Date.now();
  while (alive(pid)) {
    if (Date.now() - started > timeoutMs) throw new Error(`pid ${pid} still alive`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return Date.now() - started;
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
        await until(`${marker}`);
        expect(readFileSync(marker, 'utf8')).toContain('IGNORED');
        await untilGone(innerPid, grace + 3_000);
        const elapsed = Date.now() - started;
        expect(elapsed).toBeGreaterThanOrEqual(grace - 250);
        expect(elapsed).toBeLessThan(grace + 3_000);
        await untilGone(child.pid ?? 0, 3_000);
        expect(childrenOf(child.pid)).toBe('');
        expect(childrenOf(innerPid)).toBe('');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!canConfine)(
    'a handler-less node inner is gone only after the grace SIGKILL',
    async () => {
      const grace = 1_500;
      const { child, innerPid } = spawnConfined(process.execPath, [
        '-e',
        'setInterval(() => {}, 1000)',
      ]);
      child.stdout?.resume();
      child.stderr?.resume();
      try {
        expect(innerPid).not.toBe(child.pid);
        const started = Date.now();
        abortConfined(child, innerPid, grace);
        const elapsed = await untilGone(innerPid, grace + 3_000);
        expect(elapsed).toBeGreaterThanOrEqual(grace - 250);
        expect(elapsed).toBeLessThan(grace + 3_000);
        await untilGone(child.pid ?? 0, 3_000);
        expect(childrenOf(child.pid)).toBe('');
        expect(childrenOf(innerPid)).toBe('');
      } finally {
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
      }
    },
  );
});

describe('late abort', () => {
  it('does not signal a pid after the wrapper has exited', async () => {
    const bystander = spawn('sleep', ['30'], { stdio: 'ignore' });
    const exited = {
      exitCode: 0,
      signalCode: null,
      once() {
        return this;
      },
    };
    try {
      abortConfined(exited, bystander.pid ?? 0, 60_000);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(alive(bystander.pid)).toBe(true);
    } finally {
      try {
        bystander.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
  });
});

describe('confined id map', () => {
  it.skipIf(!tool('unshare'))('kills the unshare child when newuidmap fails', async () => {
    const bin = mkdtempSync(path.join(tmpdir(), 's2-nomap-'));
    const saved = process.env.PATH;
    writeFileSync(path.join(bin, 'newuidmap'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    chmodSync(path.join(bin, 'newuidmap'), 0o755);
    process.env.PATH = `${bin}:${saved ?? ''}`;
    const table = (): string => {
      try {
        return execFileSync('ps', ['-eo', 'pid,ppid,cmd'], { encoding: 'utf8' });
      } catch {
        return '';
      }
    };
    try {
      expect(() => spawnConfined('sleep', ['47'])).toThrow();
      const started = Date.now();
      let ours: string[] = [];
      while (Date.now() - started < 2_000) {
        const rows = table().split('\n');
        ours = rows.filter((line) => line.includes(` ${process.pid} `) && line.includes('unshare'));
        if (!table().includes('sleep 47') && ours.length === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      expect(table()).not.toContain('sleep 47');
      expect(ours).toEqual([]);
    } finally {
      process.env.PATH = saved;
      rmSync(bin, { recursive: true, force: true });
    }
  });
});
