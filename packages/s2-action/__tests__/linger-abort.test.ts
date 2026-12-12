import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GATE_HOST, GATE_PORT } from '../src/ids.js';
import { ABORT_GRACE_MS, launchScenario } from '../src/launch.js';

function tool(name: string): boolean {
  try {
    execFileSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const canConfine = tool('unshare') && tool('newuidmap') && tool('newgidmap');

function alive(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function descendants(root: number): number[] {
  let rows = '';
  try {
    rows = execFileSync('ps', ['-eo', 'pid,ppid'], { encoding: 'utf8' });
  } catch {
    return [];
  }
  const children = new Map<number, number[]>();
  for (const line of rows.split('\n').slice(1)) {
    const [pidText, ppidText] = line.trim().split(/\s+/);
    const pid = Number(pidText);
    const ppid = Number(ppidText);
    if (!pid || !ppid) continue;
    const list = children.get(ppid) ?? [];
    list.push(pid);
    children.set(ppid, list);
  }
  const found: number[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    found.push(current);
    pending.push(...(children.get(current) ?? []));
  }
  return found;
}

describe('linger abort', () => {
  it.skipIf(!canConfine)(
    'SIGTERMs, SIGKILLs at 8s, reaps every child, and rejects a later effect',
    async () => {
      const signals: { signal: string; at: number }[] = [];
      let innerPid = 0;
      let wrapperPid = 0;
      let runDir = '';
      const controller = new AbortController();
      const running = launchScenario('linger', {
        signal: controller.signal,
        onRunDir: (dir) => {
          runDir = dir;
        },
        onConfined: (info) => {
          innerPid = info.innerPid;
          wrapperPid = info.wrapperPid;
        },
        onAbortSignal: (signal) => {
          signals.push({ signal, at: Date.now() });
        },
      });
      const gateProbe = `const net=require('net');const s=net.connect(${GATE_PORT},'${GATE_HOST}',()=>{s.end();process.exit(0)});s.setTimeout(2000,()=>process.exit(3));s.on('error',()=>process.exit(2));`;
      try {
        const readyAt = Date.now();
        while (runDir === '' || !existsSync(path.join(runDir, 'executor', 'linger-ready'))) {
          if (Date.now() - readyAt > 90_000) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(existsSync(path.join(runDir, 'executor', 'linger-ready'))).toBe(true);
        expect(innerPid).toBeGreaterThan(0);
        const open = execFileSync(
          'nsenter',
          ['-t', String(innerPid), '-U', '--preserve-credentials', '-n', 'node', '-e', gateProbe],
          { encoding: 'utf8' },
        );
        expect(open).toBe('');
        const before = [...descendants(wrapperPid), ...descendants(innerPid)];
        expect(before.length).toBeGreaterThan(2);
        const abortedAt = Date.now();
        controller.abort();
        const result = await running;
        const term = signals.find((row) => row.signal === 'SIGTERM');
        const kill = signals.find((row) => row.signal === 'SIGKILL');
        expect(term).toBeTruthy();
        expect(kill).toBeTruthy();
        expect((kill?.at ?? 0) - (term?.at ?? 0)).toBeGreaterThanOrEqual(ABORT_GRACE_MS - 500);
        expect((kill?.at ?? 0) - abortedAt).toBeGreaterThanOrEqual(ABORT_GRACE_MS - 500);
        expect((kill?.at ?? 0) - abortedAt).toBeLessThan(ABORT_GRACE_MS + 4_000);
        for (const pid of before) expect(alive(pid)).toBe(false);
        expect(alive(innerPid)).toBe(false);
        expect(alive(wrapperPid)).toBe(false);
        expect(result.effects).toBe(0);
        expect(result.ok).toBe(false);
        expect(() =>
          execFileSync(
            'nsenter',
            ['-t', String(innerPid), '-U', '--preserve-credentials', '-n', 'node', '-e', gateProbe],
            { encoding: 'utf8' },
          ),
        ).toThrow();
        expect(existsSync(runDir)).toBe(false);
      } finally {
        if (!controller.signal.aborted) controller.abort();
        await running.catch(() => undefined);
      }
    },
    150_000,
  );
});
