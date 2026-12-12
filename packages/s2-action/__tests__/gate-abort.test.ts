import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { actionDigest } from '../src/binding.js';
import { GATE_HOST, GATE_ORIGIN, GATE_PORT } from '../src/ids.js';
import { launchScenario, setForwardPause } from '../src/launch.js';

function tool(name: string): boolean {
  const result = spawnSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' });
  return result.status === 0;
}

const canConfine = tool('unshare') && tool('newuidmap') && tool('newgidmap') && tool('nsenter');

function reap(pid: number): void {
  if (!pid) return;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // already gone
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

function commandLine(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/cmdline`).toString('utf8');
  } catch {
    return '';
  }
}

function gatePid(root: number): number {
  const found = descendants(root).find((pid) => commandLine(pid).includes('gate.js'));
  if (!found) throw new Error('gate pid missing');
  return found;
}

function alive(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const state = stat.match(/\)\s+(\S)/)?.[1];
    return state !== undefined && state !== 'Z';
  } catch {
    return false;
  }
}

function effects(runDir: string): number {
  const file = path.join(runDir, 'fixture.log');
  if (!existsSync(file)) return 0;
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.includes('"kind":"effect"')).length;
}

async function waitFor(file: string, timeoutMs: number): Promise<boolean> {
  const started = Date.now();
  while (!existsSync(file)) {
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return true;
}

function writeControl(pid: number, uid: number, file: string, text: string): void {
  const result = spawnSync(
    'nsenter',
    [
      '-t',
      String(pid),
      '-U',
      '-S',
      String(uid),
      '-G',
      String(uid),
      '--',
      process.execPath,
      '-e',
      "require('fs').writeFileSync(process.argv[1], process.argv[2], {mode:0o640})",
      file,
      text,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `nsenter uid ${uid} failed`);
  }
}

function nsenterNode(pid: number, script: string, args: string[]): ChildProcess {
  return spawn(
    'nsenter',
    [
      '-t',
      String(pid),
      '-U',
      '--preserve-credentials',
      '-n',
      '--',
      process.execPath,
      script,
      ...args,
    ],
    { stdio: 'ignore' },
  );
}

const PROBE = `
const fs = require('fs');
const tls = require('tls');
const ca = fs.readFileSync(process.argv[2]);
const head = fs.readFileSync(process.argv[3]);
const body = fs.readFileSync(process.argv[4]);
const ready = process.argv[5];
const go = process.argv[6];
const out = process.argv[7];
const socket = tls.connect(
  { host: ${JSON.stringify(GATE_HOST)}, port: ${GATE_PORT}, servername: 'gate', ca, rejectUnauthorized: true },
  () => {
    socket.write(head);
    if (body.length === 0) return;
    fs.writeFileSync(ready, '1');
    const wait = setInterval(() => {
      if (!fs.existsSync(go)) return;
      clearInterval(wait);
      socket.write(body);
    }, 20);
  },
);
const chunks = [];
socket.setTimeout(5000);
const finish = (value) => {
  try { fs.writeFileSync(out, value); } catch { /* the run dir is still there */ }
  socket.destroy();
};
socket.on('data', (chunk) => chunks.push(chunk));
socket.on('end', () => finish(Buffer.concat(chunks)));
socket.on('timeout', () => finish(Buffer.from('timeout')));
socket.on('error', (error) => finish(Buffer.from(error.code || 'error')));
`;

function requestBytes(input: {
  cookie: string;
  contentType: string;
  nonce: string;
  body: Buffer;
}): { head: Buffer; body: Buffer } {
  const headers = [
    `Host: ${GATE_HOST}:${GATE_PORT}`,
    `Cookie: ${input.cookie}`,
    `Content-Type: ${input.contentType}`,
    `x-s2-dispatch: ${input.nonce}`,
    `Content-Length: ${input.body.length}`,
    'Connection: close',
  ];
  return {
    head: Buffer.from(`POST /submit HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`, 'latin1'),
    body: input.body,
  };
}

function issueTicket(
  pid: number,
  runDir: string,
  body: Buffer,
  cookie: string,
  contentType: string,
  nonce: string,
): void {
  const bound = actionDigest({
    method: 'POST',
    url: `${GATE_ORIGIN}/submit`,
    body,
    contentType,
    cookie,
  });
  const id = randomBytes(8).toString('hex');
  const expiresAt = Date.now() + 60_000;
  writeControl(
    pid,
    2,
    path.join(runDir, 'control', `issue-${id}`),
    JSON.stringify({ id, digest: bound.digest, expiresAt, cost: '0' }),
  );
  writeControl(
    pid,
    1,
    path.join(runDir, 'control', `arm-${id}`),
    JSON.stringify({ id, digest: bound.digest, nonce }),
  );
}

describe('gate abort', () => {
  it.skipIf(!canConfine)(
    'refuses a ticket issued after abort and produces no effect',
    async () => {
      let runDir = '';
      let innerPid = 0;
      const controller = new AbortController();
      const running = launchScenario('hold', {
        signal: controller.signal,
        onRunDir: (dir) => {
          runDir = dir;
        },
        onConfined: (info) => {
          innerPid = info.innerPid;
        },
      });
      const scratch = mkdtempSync(path.join(tmpdir(), 's2-gate-abort-'));
      const script = path.join(scratch, 'probe.cjs');
      writeFileSync(script, PROBE);
      let probe: ChildProcess | undefined;
      try {
        expect(await waitFor(path.join(runDir, 'executor', 'hold-ready'), 90_000)).toBe(true);
        const body = Buffer.from('field=after-abort');
        const cookie = 'sid=after-abort';
        const contentType = 'application/x-www-form-urlencoded';
        const nonce = randomBytes(16).toString('hex');
        const bytes = requestBytes({ cookie, contentType, nonce, body });
        const head = path.join(scratch, 'head');
        const whole = path.join(scratch, 'body');
        const out = path.join(scratch, 'out');
        writeFileSync(head, Buffer.concat([bytes.head, bytes.body]));
        writeFileSync(whole, Buffer.alloc(0));
        controller.abort();
        expect(existsSync(path.join(runDir, 'bridge-stop'))).toBe(true);
        issueTicket(innerPid, runDir, body, cookie, contentType, nonce);
        probe = nsenterNode(innerPid, script, [
          path.join(runDir, 'certs', 'ca.pem'),
          head,
          whole,
          path.join(scratch, 'ready'),
          path.join(scratch, 'go'),
          out,
        ]);
        expect(await waitFor(out, 8_000)).toBe(true);
        const response = readFileSync(out).toString('latin1');
        expect(response).toContain('403');
        expect(response).toContain('x-s2-reason: stopped');
        expect(effects(runDir)).toBe(0);
      } finally {
        probe?.kill('SIGKILL');
        reap(innerPid);
        if (!controller.signal.aborted) controller.abort();
        await running.catch(() => undefined);
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    90_000,
  );

  it.skipIf(!canConfine)(
    'does not forward a request buffered on an open connection at abort',
    async () => {
      let runDir = '';
      let innerPid = 0;
      const controller = new AbortController();
      const running = launchScenario('hold', {
        signal: controller.signal,
        onRunDir: (dir) => {
          runDir = dir;
        },
        onConfined: (info) => {
          innerPid = info.innerPid;
        },
      });
      const scratch = mkdtempSync(path.join(tmpdir(), 's2-gate-buffer-'));
      const script = path.join(scratch, 'probe.cjs');
      writeFileSync(script, PROBE);
      let probe: ChildProcess | undefined;
      try {
        expect(await waitFor(path.join(runDir, 'executor', 'hold-ready'), 90_000)).toBe(true);
        const body = Buffer.from('field=buffered');
        const cookie = 'sid=buffered';
        const contentType = 'application/x-www-form-urlencoded';
        const nonce = randomBytes(16).toString('hex');
        issueTicket(innerPid, runDir, body, cookie, contentType, nonce);
        const bytes = requestBytes({ cookie, contentType, nonce, body });
        const head = path.join(scratch, 'head');
        const rest = path.join(scratch, 'body');
        const ready = path.join(scratch, 'ready');
        const go = path.join(scratch, 'go');
        const out = path.join(scratch, 'out');
        writeFileSync(head, bytes.head);
        writeFileSync(rest, bytes.body);
        probe = nsenterNode(innerPid, script, [
          path.join(runDir, 'certs', 'ca.pem'),
          head,
          rest,
          ready,
          go,
          out,
        ]);
        expect(await waitFor(ready, 8_000)).toBe(true);
        expect(effects(runDir)).toBe(0);
        controller.abort();
        expect(existsSync(path.join(runDir, 'bridge-stop'))).toBe(true);
        writeFileSync(go, '1');
        expect(await waitFor(out, 8_000)).toBe(true);
        const response = readFileSync(out).toString('latin1');
        expect(response).toContain('403');
        expect(response).toContain('x-s2-reason: stopped');
        expect(effects(runDir)).toBe(0);
      } finally {
        probe?.kill('SIGKILL');
        reap(innerPid);
        if (!controller.signal.aborted) controller.abort();
        await running.catch(() => undefined);
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    90_000,
  );

  it.skipIf(!canConfine)(
    'refuses a valid ticket at forward time and produces no effect',
    async () => {
      let runDir = '';
      let innerPid = 0;
      const controller = new AbortController();
      const running = launchScenario('hold', {
        signal: controller.signal,
        onRunDir: (dir) => {
          runDir = dir;
        },
        onConfined: (info) => {
          innerPid = info.innerPid;
        },
      });
      const scratch = mkdtempSync(path.join(tmpdir(), 's2-gate-forward-'));
      const script = path.join(scratch, 'probe.cjs');
      writeFileSync(script, PROBE);
      let probe: ChildProcess | undefined;
      try {
        expect(await waitFor(path.join(runDir, 'executor', 'hold-ready'), 90_000)).toBe(true);
        writeFileSync(path.join(runDir, 'forward-hold'), '1');
        const body = Buffer.from('field=forward-time');
        const cookie = 'sid=forward-time';
        const contentType = 'application/x-www-form-urlencoded';
        const nonce = randomBytes(16).toString('hex');
        const bound = actionDigest({
          method: 'POST',
          url: `${GATE_ORIGIN}/submit`,
          body,
          contentType,
          cookie,
        });
        issueTicket(innerPid, runDir, body, cookie, contentType, nonce);
        const bytes = requestBytes({ cookie, contentType, nonce, body });
        const head = path.join(scratch, 'head');
        const rest = path.join(scratch, 'body');
        const out = path.join(scratch, 'out');
        writeFileSync(head, Buffer.concat([bytes.head, bytes.body]));
        writeFileSync(rest, Buffer.alloc(0));
        probe = nsenterNode(innerPid, script, [
          path.join(runDir, 'certs', 'ca.pem'),
          head,
          rest,
          path.join(scratch, 'ready'),
          path.join(scratch, 'go'),
          out,
        ]);
        expect(await waitFor(path.join(runDir, 'forward-holding'), 8_000)).toBe(true);
        controller.abort();
        expect(existsSync(path.join(runDir, 'bridge-stop'))).toBe(true);
        expect(await waitFor(out, 8_000)).toBe(true);
        const response = readFileSync(out).toString('latin1');
        expect(response).toContain('403');
        expect(response).toContain('x-s2-reason: stopped');
        const gateLog = readFileSync(path.join(runDir, 'gate.log'), 'utf8');
        expect(gateLog).toContain(bound.digest);
        expect(gateLog).toContain('"reason":"stopped"');
        expect(gateLog).not.toContain('"decision":"forward"');
        expect(effects(runDir)).toBe(0);
      } finally {
        probe?.kill('SIGKILL');
        reap(innerPid);
        if (!controller.signal.aborted) controller.abort();
        await running.catch(() => undefined);
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    90_000,
  );

  it.skipIf(!canConfine)(
    'refuses a consequential forward while the firewall pause is set and forwards it after it clears',
    async () => {
      let runDir = '';
      let innerPid = 0;
      const controller = new AbortController();
      const running = launchScenario('hold', {
        signal: controller.signal,
        onRunDir: (dir) => {
          runDir = dir;
        },
        onConfined: (info) => {
          innerPid = info.innerPid;
        },
      });
      const scratch = mkdtempSync(path.join(tmpdir(), 's2-gate-pause-'));
      const script = path.join(scratch, 'probe.cjs');
      writeFileSync(script, PROBE);
      const probes: ChildProcess[] = [];
      const send = async (label: string, bytes: { head: Buffer; body: Buffer }) => {
        const head = path.join(scratch, `${label}-head`);
        const rest = path.join(scratch, `${label}-body`);
        const out = path.join(scratch, `${label}-out`);
        writeFileSync(head, Buffer.concat([bytes.head, bytes.body]));
        writeFileSync(rest, Buffer.alloc(0));
        probes.push(
          nsenterNode(innerPid, script, [
            path.join(runDir, 'certs', 'ca.pem'),
            head,
            rest,
            path.join(scratch, `${label}-ready`),
            path.join(scratch, `${label}-go`),
            out,
          ]),
        );
        expect(await waitFor(out, 8_000)).toBe(true);
        return readFileSync(out).toString('latin1');
      };
      try {
        expect(await waitFor(path.join(runDir, 'executor', 'hold-ready'), 90_000)).toBe(true);
        expect(setForwardPause(runDir, true)).toBe(true);
        const body = Buffer.from('field=paused');
        const cookie = 'sid=paused';
        const contentType = 'application/x-www-form-urlencoded';
        const nonce = randomBytes(16).toString('hex');
        const bound = actionDigest({
          method: 'POST',
          url: `${GATE_ORIGIN}/submit`,
          body,
          contentType,
          cookie,
        });
        issueTicket(innerPid, runDir, body, cookie, contentType, nonce);
        const bytes = requestBytes({ cookie, contentType, nonce, body });
        const paused = await send('paused', bytes);
        expect(paused).toContain('403');
        expect(paused).toContain('x-s2-reason: firewall-paused');
        expect(readFileSync(path.join(runDir, 'gate.log'), 'utf8')).not.toContain(
          '"decision":"forward"',
        );
        expect(effects(runDir)).toBe(0);

        expect(setForwardPause(runDir, false)).toBe(true);
        const resumed = await send('resumed', bytes);
        expect(resumed).not.toContain('x-s2-reason');
        const gateLog = readFileSync(path.join(runDir, 'gate.log'), 'utf8');
        expect(gateLog).toContain(bound.digest);
        expect(gateLog).toContain('"reason":"firewall-paused"');
        expect(gateLog).toContain('"decision":"forward"');
        expect(effects(runDir)).toBe(1);
      } finally {
        for (const probe of probes) probe.kill('SIGKILL');
        reap(innerPid);
        if (!controller.signal.aborted) controller.abort();
        await running.catch(() => undefined);
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    90_000,
  );

  it.skipIf(!canConfine)(
    'kills the gate when bridge-stop cannot be written',
    async () => {
      let runDir = '';
      let innerPid = 0;
      const controller = new AbortController();
      const running = launchScenario('hold', {
        signal: controller.signal,
        onRunDir: (dir) => {
          runDir = dir;
        },
        onConfined: (info) => {
          innerPid = info.innerPid;
        },
      });
      try {
        expect(await waitFor(path.join(runDir, 'executor', 'hold-ready'), 90_000)).toBe(true);
        const gate = gatePid(innerPid);
        symlinkSync(path.join(runDir, 'missing-bridge-stop'), path.join(runDir, 'bridge-stop'));
        const started = Date.now();
        controller.abort();
        while (alive(gate)) {
          if (Date.now() - started > 1_000) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(alive(gate)).toBe(false);
        expect(Date.now() - started).toBeLessThan(1_000);
        expect(effects(runDir)).toBe(0);
      } finally {
        reap(innerPid);
        if (!controller.signal.aborted) controller.abort();
        await running.catch(() => undefined);
      }
    },
    90_000,
  );
});
