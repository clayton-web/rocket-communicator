import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionDigestFromHashes, hostFromUrl } from './binding.js';
import { identityMap, readSubid } from './slots.js';
import { sleepMs } from './sleep.js';
import { stopFile } from './stop.js';

export interface AdapterPrepared {
  id: string;
  digest: string;
  expiresAt: number;
  cost: string;
  method: string;
  url: string;
  bodySha256: string;
  contentType: string;
  cookieSha256: string;
}

export interface AdapterApproval {
  payload: string;
  signature: string;
}

export interface AdapterAck {
  seq: number;
  op: string;
  decision?: string;
  reason?: string;
  issued?: string;
  effects?: number;
  ok?: string;
  ignored?: string;
}

export interface AdapterSession {
  readonly prepared: AdapterPrepared;
  readonly runDir: string;
  authorize(approval: AdapterApproval): Promise<AdapterAck>;
  execute(): Promise<AdapterAck>;
  /** Ask the executor to drop a command where it can write. The host channel ignores it. */
  plantExecutorCommand(): Promise<AdapterAck>;
  /** Another host round trip. It does not read files the executor can write. */
  status(): Promise<AdapterAck>;
  finish(): Promise<void>;
}

const PREPARED_ID = /^[0-9a-f]{16}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Refuse a prepared record whose id or digest is the wrong shape, or whose digest does not match the published hashes. */
export function validatePrepared(prepared: AdapterPrepared): void {
  if (!PREPARED_ID.test(prepared.id)) {
    throw new Error('prepared action id is not 16 hex characters');
  }
  const hashes: Array<[string, string]> = [
    ['digest', prepared.digest],
    ['bodySha256', prepared.bodySha256],
    ['cookieSha256', prepared.cookieSha256],
  ];
  for (const [name, value] of hashes) {
    if (!SHA256_HEX.test(value)) {
      throw new Error(`prepared ${name} is not a sha256 hex digest`);
    }
  }
  let host = '';
  try {
    host = hostFromUrl(prepared.url);
  } catch {
    throw new Error('prepared url is not absolute');
  }
  const recomputed = actionDigestFromHashes({
    method: prepared.method,
    url: prepared.url,
    host,
    bodySha256: prepared.bodySha256,
    contentType: prepared.contentType,
    cookieSha256: prepared.cookieSha256,
  });
  if (recomputed !== prepared.digest) {
    throw new Error('prepared digest does not match the published hashes');
  }
}

export interface LaunchResult {
  scenario: string;
  ok: boolean;
  refused: boolean;
  effects: number;
  reasons: string[];
  judgment: string | null;
  finalStatus: string | null;
  workflowId: string | null;
  usageKinds: string[];
  privacyClean: boolean;
  transitionsOk: boolean;
  details: Record<string, string | number | boolean>;
  error?: string;
  /** Host path of this run. Set by launchScenario after the namespace exits. */
  runDir?: string;
}

function distPath(name: string): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, here.endsWith(`${path.sep}src`) ? '../dist' : '.', name);
}

/**
 * Uid and gid maps for one confined launch. The gid block is the same shape as
 * the uid block, read from /etc/subgid rather than the subuid start.
 */
function subordinateMaps(slotIndex: number | null): {
  uid: { hostStart: number; count: number };
  gid: { hostStart: number; count: number };
} {
  return {
    uid: identityMap(slotIndex, readSubid('/etc/subuid')),
    gid: identityMap(slotIndex, readSubid('/etc/subgid')),
  };
}

function writeCerts(runDir: string): void {
  const certs = path.join(runDir, 'certs');
  mkdirSync(certs, { mode: 0o755 });
  const openssl = (args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' });
  openssl([
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-keyout',
    path.join(certs, 'ca.key'),
    '-out',
    path.join(certs, 'ca.pem'),
    '-days',
    '1',
    '-nodes',
    '-subj',
    '/CN=s2-local-ca',
  ]);
  openssl([
    'req',
    '-newkey',
    'rsa:2048',
    '-keyout',
    path.join(certs, 'fixture.key'),
    '-out',
    path.join(certs, 'fixture.csr'),
    '-nodes',
    '-subj',
    '/CN=fixture',
  ]);
  openssl([
    'req',
    '-newkey',
    'rsa:2048',
    '-keyout',
    path.join(certs, 'gate.key'),
    '-out',
    path.join(certs, 'gate.csr'),
    '-nodes',
    '-subj',
    '/CN=gate',
  ]);
  writeFileSync(path.join(certs, 'fix.ext'), 'subjectAltName=DNS:fixture\n');
  writeFileSync(path.join(certs, 'gate.ext'), 'subjectAltName=IP:10.88.1.1,DNS:gate\n');
  openssl([
    'x509',
    '-req',
    '-in',
    path.join(certs, 'fixture.csr'),
    '-CA',
    path.join(certs, 'ca.pem'),
    '-CAkey',
    path.join(certs, 'ca.key'),
    '-CAcreateserial',
    '-out',
    path.join(certs, 'fixture.pem'),
    '-days',
    '1',
    '-extfile',
    path.join(certs, 'fix.ext'),
  ]);
  openssl([
    'x509',
    '-req',
    '-in',
    path.join(certs, 'gate.csr'),
    '-CA',
    path.join(certs, 'ca.pem'),
    '-CAkey',
    path.join(certs, 'ca.key'),
    '-CAcreateserial',
    '-out',
    path.join(certs, 'gate.pem'),
    '-days',
    '1',
    '-extfile',
    path.join(certs, 'gate.ext'),
  ]);
}

/**
 * Run one scenario inside a fresh user and network namespace.
 * A STOP marker in evidenceRoot refuses the run before any process starts.
 */
export async function launchScenario(
  scenario: string,
  options: {
    evidenceRoot?: string;
    scenarioFile?: Record<string, string | number>;
    /** Set to use that slot's subordinate uid block. Omit to keep the 4-id map. */
    slotIndex?: number;
    /** Aborting stops the confined scenario so shutdown can finish the launch. */
    signal?: AbortSignal;
    /** Keep the run directory for a caller that still has to read it. */
    retainRunDir?: boolean;
    onRunDir?: (dir: string) => void;
    onConfined?: (info: { innerPid: number; wrapperPid: number }) => void;
    onAbortSignal?: (signal: NodeJS.Signals, pid: number) => void;
  } = {},
): Promise<LaunchResult> {
  if (options.evidenceRoot && existsSync(stopFile(options.evidenceRoot))) {
    return {
      scenario,
      ok: false,
      refused: true,
      effects: 0,
      reasons: ['stop-marker'],
      judgment: null,
      finalStatus: null,
      workflowId: null,
      usageKinds: [],
      privacyClean: true,
      transitionsOk: true,
      details: {},
    };
  }
  const root = path.join(tmpdir(), 's2-action');
  mkdirSync(root, { recursive: true, mode: 0o711 });
  chmodSync(root, 0o711);
  let runDir = '';
  try {
    runDir = mkdtempSync(path.join(root, 'run-'));
    options.onRunDir?.(runDir);
    writeCerts(runDir);
    writeFileSync(
      path.join(runDir, 'scenario.json'),
      JSON.stringify({ bodyKind: 'urlencoded', cost: '0', ...(options.scenarioFile ?? {}) }),
    );
    if (options.signal?.aborted) {
      return { ...fail(scenario, 'stopped'), refused: true };
    }
    const { child, logs, innerPid } = startConfined(
      runDir,
      scenario,
      options.evidenceRoot ?? '',
      options.slotIndex ?? null,
    );
    options.onConfined?.({ innerPid, wrapperPid: child.pid ?? 0 });
    // inner.js has no SIGTERM handler. While it is inside spawnSync a handler
    // would not run anyway, so the grace SIGKILL is what ends the namespace.
    // The gate keeps accepting during that window unless bridge-stop is there
    // before SIGTERM. Cleanup of subordinate-owned files is done here, after
    // the process is gone.
    const onAbort = () => {
      if (!deliverBridgeStop(runDir)) killGate(child, innerPid);
      abortConfined(child, innerPid, ABORT_GRACE_MS, options.onAbortSignal);
    };
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });
    let finished = false;
    try {
      finished = await waitExit(child, 180_000);
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
    if (!finished) {
      child.kill('SIGKILL');
      return fail(scenario, `timed out\n${logs.stderr.slice(-2000)}`);
    }
    const resultPath = path.join(runDir, 'verdict', 'result.json');
    if (!existsSync(resultPath))
      return fail(scenario, `no result\n${logs.stderr.slice(-2000)}\n${logs.stdout.slice(-2000)}`);
    const parsed = JSON.parse(readFileSync(resultPath, 'utf8')) as LaunchResult;
    if (parsed.error && logs.stderr) parsed.error = `${parsed.error}\n${logs.stderr.slice(-1000)}`;
    return { ...parsed, runDir };
  } finally {
    if (runDir && options.retainRunDir !== true) removeRunDir(runDir);
  }
}

/**
 * Chrome stays up inside the S2 namespace. The caller drives prepare's approval
 * and the one execute through the returned session. The owner key is the
 * caller's synthetic P-256 key.
 */
export async function withAdapterRun(
  keys: { publicKeyPem: string; privateKeyPem: string },
  fn: (session: AdapterSession) => Promise<void>,
  options: { retainRunDir?: boolean } = {},
): Promise<LaunchResult> {
  const root = path.join(tmpdir(), 's2-action');
  mkdirSync(root, { recursive: true, mode: 0o711 });
  chmodSync(root, 0o711);
  let runDir = '';
  try {
    return await runAdapter(keys, fn, (dir) => {
      runDir = dir;
    });
  } finally {
    if (runDir && options.retainRunDir !== true) removeRunDir(runDir);
  }
}

async function runAdapter(
  keys: { publicKeyPem: string; privateKeyPem: string },
  fn: (session: AdapterSession) => Promise<void>,
  rememberDir: (dir: string) => void,
): Promise<LaunchResult> {
  const root = path.join(tmpdir(), 's2-action');
  mkdirSync(root, { recursive: true, mode: 0o711 });
  chmodSync(root, 0o711);
  const runDir = mkdtempSync(path.join(root, 'run-'));
  rememberDir(runDir);
  writeCerts(runDir);
  writeFileSync(
    path.join(runDir, 'scenario.json'),
    JSON.stringify({ bodyKind: 'urlencoded', cost: '0', adapter: true }),
  );
  mkdirSync(path.join(runDir, 'owner'), { mode: 0o755 });
  writeFileSync(path.join(runDir, 'owner', 'key.pem'), keys.privateKeyPem, { mode: 0o600 });
  writeFileSync(path.join(runDir, 'owner', 'pub.pem'), keys.publicKeyPem, { mode: 0o644 });
  const { child, logs } = startConfined(runDir, 'adapter', '', null);
  const exitPromise = waitExit(child, 180_000);
  try {
    const prepared = JSON.parse(
      await pollText(path.join(runDir, 'verdict', 'prepared.json'), 90_000),
    ) as AdapterPrepared;
    validatePrepared(prepared);
    let seq = 0;
    const rpc = async (
      op: string,
      extra: Record<string, string> = {},
      timeoutMs = 90_000,
    ): Promise<AdapterAck> => {
      seq += 1;
      const current = seq;
      const cmd = path.join(runDir, 'verdict', 'adapter-cmd.json');
      const tmp = path.join(runDir, 'verdict', `adapter-cmd.${current}.tmp`);
      writeFileSync(tmp, JSON.stringify({ seq: current, op, ...extra }), { mode: 0o600 });
      renameSync(tmp, cmd);
      const ack = JSON.parse(
        await pollText(path.join(runDir, 'verdict', 'adapter-ack.json'), timeoutMs, (text) => {
          try {
            return (JSON.parse(text) as AdapterAck).seq === current;
          } catch {
            return false;
          }
        }),
      ) as AdapterAck;
      return ack;
    };
    let finished = false;
    const session: AdapterSession = {
      prepared,
      runDir,
      authorize: (approval) =>
        rpc('authorize', { payload: approval.payload, signature: approval.signature }),
      execute: () => rpc('execute'),
      plantExecutorCommand: () => rpc('plant-executor-cmd'),
      status: () => rpc('status'),
      finish: async () => {
        if (finished) return;
        finished = true;
        await rpc('finish', {}, 20_000);
      },
    };
    try {
      await fn(session);
    } finally {
      if (!finished) {
        try {
          await session.finish();
        } catch {
          child.kill('SIGKILL');
        }
      }
    }
  } catch (error) {
    child.kill('SIGKILL');
    const message = error instanceof Error ? error.message : String(error);
    return fail('adapter', `${message}\n${logs.stderr.slice(-2000)}`);
  }
  const finished = await exitPromise;
  if (!finished) {
    child.kill('SIGKILL');
    return fail('adapter', `timed out\n${logs.stderr.slice(-2000)}`);
  }
  const resultPath = path.join(runDir, 'verdict', 'result.json');
  if (!existsSync(resultPath)) return fail('adapter', `no result\n${logs.stderr.slice(-2000)}`);
  const parsed = JSON.parse(readFileSync(resultPath, 'utf8')) as LaunchResult;
  if (parsed.error && logs.stderr) parsed.error = `${parsed.error}\n${logs.stderr.slice(-1000)}`;
  return { ...parsed, runDir };
}

/** The confined process receives only the variables it needs to start. */
const CHILD_ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'LC_MESSAGES',
  'TZ',
];

export function confinedEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of CHILD_ENV_ALLOWLIST) {
    const value = source[key];
    if (typeof value === 'string' && value.length > 0) env[key] = value;
  }
  return env;
}

/** How long a confined child may take to exit after SIGTERM before SIGKILL. */
export const ABORT_GRACE_MS = 8_000;

/** Same path gate.ts reads. Present means every later forward is refused. */
function bridgeStopFile(runDir: string): string {
  return path.join(runDir, 'bridge-stop');
}

/** Same name gate.ts reads. Present means the gate forwards no consequential request. */
export const FORWARD_PAUSE_FILE = 'forward-pause';

/**
 * Write or remove the pause marker in a run directory. True when the directory
 * is in the requested state. The gate treats an unreadable marker as paused.
 */
export function setForwardPause(runDir: string, paused: boolean): boolean {
  const file = path.join(runDir, FORWARD_PAUSE_FILE);
  try {
    if (paused) writeFileSync(file, 'firewall\n', { mode: 0o644 });
    else rmSync(file, { force: true });
  } catch {
    // The state check below reports the failure.
  }
  return existsSync(file) === paused;
}

/** Write the marker the gate already checks. True when the gate can see it. */
function deliverBridgeStop(runDir: string): boolean {
  const file = bridgeStopFile(runDir);
  try {
    writeFileSync(file, 'abort\n', { flag: 'wx', mode: 0o644 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
  }
  return existsSync(file);
}

function descendantPids(root: number): number[] {
  const found: number[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    found.push(current);
    let listed = '';
    try {
      listed = execFileSync('ps', ['--ppid', String(current), '-o', 'pid='], { encoding: 'utf8' });
    } catch {
      continue;
    }
    for (const line of listed.split('\n')) {
      const pid = Number(line.trim());
      if (pid) pending.push(pid);
    }
  }
  return found;
}

function processCommand(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/cmdline`).toString('utf8');
  } catch {
    return '';
  }
}

function wrapperExited(holder: {
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
}): boolean {
  return holder.exitCode !== null || holder.signalCode !== null;
}

/**
 * The stop file could not be written. Kill the gate so it cannot forward.
 * After the wrapper has exited, do nothing: the pid may have been reused.
 */
function killGate(
  holder: {
    readonly exitCode: number | null;
    readonly signalCode: NodeJS.Signals | null;
  },
  innerPid: number,
): void {
  if (wrapperExited(holder)) return;
  let killed = false;
  for (const pid of descendantPids(innerPid)) {
    if (wrapperExited(holder)) return;
    if (!processCommand(pid).includes('gate.js')) continue;
    if (wrapperExited(holder)) return;
    signalPid(pid, 'SIGKILL');
    killed = true;
  }
  if (killed || wrapperExited(holder)) return;
  signalPid(innerPid, 'SIGKILL');
}

/**
 * SIGTERM the inner process. util-linux unshare does not forward that signal.
 * The real inner.js is namespace PID 1 with no SIGTERM handler, so the kernel
 * drops TERM and the grace SIGKILL is what ends it. SIGKILL of that pid tears
 * the namespace down; the wrapper is left to exit on its own.
 * Returns immediately so a stop can be recorded before anyone waits.
 * A late call, after the wrapper has exited, does nothing: it must not arm a
 * timer or signal a pid that may have been reused.
 */
export function abortConfined(
  holder: {
    once(event: 'exit', listener: () => void): unknown;
    readonly exitCode: number | null;
    readonly signalCode: NodeJS.Signals | null;
  },
  innerPid: number,
  graceMs = ABORT_GRACE_MS,
  onSignal?: (signal: NodeJS.Signals, pid: number) => void,
): void {
  if (holder.exitCode !== null || holder.signalCode !== null) return;
  signalPid(innerPid, 'SIGTERM', onSignal);
  const timer = setTimeout(() => {
    if (pidAlive(innerPid)) signalPid(innerPid, 'SIGKILL', onSignal);
  }, graceMs);
  timer.unref();
  holder.once('exit', () => clearTimeout(timer));
}

/** Same namespace and id map as a scenario. Tests use it with a short command. */
export function spawnConfined(
  command: string,
  args: readonly string[],
  slotIndex: number | null = null,
  prepare?: (child: ReturnType<typeof spawn>) => void,
): { child: ReturnType<typeof spawn>; innerPid: number } {
  const uid = Number(execFileSync('id', ['-u'], { encoding: 'utf8' }).trim());
  const gid = Number(execFileSync('id', ['-g'], { encoding: 'utf8' }).trim());
  const child = spawn(
    'unshare',
    [
      '--user',
      '--net',
      '--mount',
      '--pid',
      '--fork',
      '--mount-proc',
      '--kill-child',
      command,
      ...args,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], env: confinedEnv() },
  );
  prepare?.(child);
  let innerPid = 0;
  try {
    innerPid = waitForChild(child.pid ?? 0);
    const ids = subordinateMaps(slotIndex);
    execFileSync('newuidmap', [
      String(innerPid),
      '0',
      String(uid),
      '1',
      '1',
      String(ids.uid.hostStart),
      String(ids.uid.count),
    ]);
    execFileSync('newgidmap', [
      String(innerPid),
      '0',
      String(gid),
      '1',
      '1',
      String(ids.gid.hostStart),
      String(ids.gid.count),
    ]);
  } catch (error) {
    reapConfined(child, innerPid);
    throw error;
  }
  return { child, innerPid };
}

function reapConfined(child: ReturnType<typeof spawn>, innerPid: number): void {
  if (innerPid > 0) signalPid(innerPid, 'SIGKILL');
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill('SIGKILL');
    } catch {
      // already exited
    }
  }
  child.once('exit', () => undefined);
}

function signalPid(
  pid: number,
  signal: NodeJS.Signals,
  onSignal?: (signal: NodeJS.Signals, pid: number) => void,
): void {
  onSignal?.(signal, pid);
  try {
    process.kill(pid, signal);
  } catch {
    // already exited
  }
}

function removeRunDir(dir: string): void {
  const listed = path.join(dir, 'cleanup-paths');
  if (existsSync(listed)) {
    for (const target of readFileSync(listed, 'utf8').split('\n')) {
      if (!target.startsWith('/tmp/')) continue;
      spawnSyncQuiet(target);
      const outside = tryRemove(target);
      if (outside) console.error(`s2 temp cleanup failed: ${target}: ${outside}`);
    }
  }
  spawnSyncQuiet(path.join(dir, 'rootfs'));
  const failure = tryRemove(dir);
  if (!failure) return;
  reclaimSubuidTree(dir);
  const again = tryRemove(dir);
  if (again) console.error(`s2 temp cleanup failed: ${dir}: ${again}`);
}

function tryRemove(dir: string): string | null {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return existsSync(dir) ? 'still present' : null;
}

function reclaimSubuidTree(dir: string): void {
  let uidRange: { start: number; count: number };
  let gidRange: { start: number; count: number };
  try {
    uidRange = readSubid('/etc/subuid');
    gidRange = readSubid('/etc/subgid');
  } catch {
    return;
  }
  const uid = Number(execFileSync('id', ['-u'], { encoding: 'utf8' }).trim());
  const gid = Number(execFileSync('id', ['-g'], { encoding: 'utf8' }).trim());
  const holder = spawn('unshare', ['--user', '--fork', '--kill-child', 'sleep', '30'], {
    stdio: 'ignore',
  });
  const inner = waitForChild(holder.pid ?? 0);
  try {
    execFileSync('newuidmap', [
      String(inner),
      '0',
      String(uid),
      '1',
      '1',
      String(uidRange.start),
      String(uidRange.count),
    ]);
    execFileSync('newgidmap', [
      String(inner),
      '0',
      String(gid),
      '1',
      '1',
      String(gidRange.start),
      String(gidRange.count),
    ]);
    execFileSync('nsenter', ['-t', String(inner), '-U', '--', 'chown', '-R', '0:0', dir]);
    execFileSync('nsenter', ['-t', String(inner), '-U', '--', 'chmod', '-R', 'u+rwx', dir]);
  } catch (error) {
    console.error(
      `s2 temp reclaim failed: ${dir}: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    signalPid(inner, 'SIGKILL');
    try {
      holder.kill('SIGKILL');
    } catch {
      // already exited
    }
  }
}

function spawnSyncQuiet(mount: string): void {
  try {
    execFileSync('umount', ['-l', mount], { stdio: 'ignore' });
  } catch {
    // not mounted
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function startConfined(
  runDir: string,
  scenario: string,
  evidenceRoot: string,
  slotIndex: number | null,
) {
  const logs = { stdout: '', stderr: '' };
  const inner = distPath('inner.js');
  const { child, innerPid } = spawnConfined(
    process.execPath,
    [inner, runDir, scenario, evidenceRoot],
    slotIndex,
    (spawned) => {
      spawned.stdout?.on('data', (chunk: Buffer) => {
        logs.stdout += chunk.toString();
      });
      spawned.stderr?.on('data', (chunk: Buffer) => {
        logs.stderr += chunk.toString();
      });
    },
  );
  writeFileSync(path.join(runDir, 'go'), '1');
  return { child, logs, innerPid };
}

function pollText(
  file: string,
  timeoutMs: number,
  accept: (text: string) => boolean = (text) => text.includes('{'),
): Promise<string> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (existsSync(file)) {
        const text = readFileSync(file, 'utf8');
        if (accept(text)) {
          clearInterval(timer);
          resolve(text);
        }
      }
      if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`timed out waiting for ${file}`));
      }
    }, 40);
  });
}

function fail(scenario: string, error: string): LaunchResult {
  return {
    scenario,
    ok: false,
    refused: false,
    effects: 0,
    reasons: [],
    judgment: null,
    finalStatus: null,
    workflowId: null,
    usageKinds: [],
    privacyClean: false,
    transitionsOk: false,
    details: {},
    error,
  };
}

function waitForChild(parentPid: number): number {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let listed = '';
    try {
      listed = execFileSync('ps', ['--ppid', String(parentPid), '-o', 'pid='], {
        encoding: 'utf8',
      }).trim();
    } catch (error) {
      // ps exits 1 when the fork is not visible yet.
      if ((error as { status?: number }).status !== 1) throw error;
    }
    const child = listed.split('\n')[0]?.trim();
    if (child) return Number(child);
    sleepMs(20);
  }
  throw new Error('namespace child did not start');
}

function waitExit(child: ReturnType<typeof spawn>, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => resolve(false), timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}
