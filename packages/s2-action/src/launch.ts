import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { subordinateUidBlock } from '@aicaa/rocket-core';
import { actionDigestFromHashes, hostFromUrl } from './binding.js';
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

function subuidRange(): { start: number; count: number } {
  const user = execFileSync('id', ['-un'], { encoding: 'utf8' }).trim();
  const line = readFileSync('/etc/subuid', 'utf8')
    .split('\n')
    .find((entry) => entry.startsWith(`${user}:`));
  if (!line) throw new Error(`no subuid range for ${user}`);
  const [, start, count] = line.split(':');
  return { start: Number(start), count: Number(count) };
}

/**
 * The default launch keeps the original 4-id map.
 * A worker slot asks for its own block inside a 64-id subordinate range.
 */
function subordinateMap(slotIndex: number | null): { hostStart: number; count: number } {
  const range = subuidRange();
  if (slotIndex === null) {
    if (range.count < 5) throw new Error('subuid range is smaller than 5');
    return { hostStart: range.start + 1, count: 4 };
  }
  const block = subordinateUidBlock(slotIndex, range.start, range.count);
  return { hostStart: block.hostStart, count: block.count };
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
  const runDir = mkdtempSync(path.join(root, 'run-'));
  writeCerts(runDir);
  writeFileSync(
    path.join(runDir, 'scenario.json'),
    JSON.stringify({ bodyKind: 'urlencoded', cost: '0', ...(options.scenarioFile ?? {}) }),
  );
  if (options.signal?.aborted) {
    return fail(scenario, 'stopped');
  }
  const { child, logs } = startConfined(
    runDir,
    scenario,
    options.evidenceRoot ?? '',
    options.slotIndex ?? null,
  );
  const onAbort = () => {
    child.kill('SIGTERM');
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
}

/**
 * Chrome stays up inside the S2 namespace. The caller drives prepare's approval
 * and the one execute through the returned session. The owner key is the
 * caller's synthetic P-256 key.
 */
export async function withAdapterRun(
  keys: { publicKeyPem: string; privateKeyPem: string },
  fn: (session: AdapterSession) => Promise<void>,
): Promise<LaunchResult> {
  const root = path.join(tmpdir(), 's2-action');
  mkdirSync(root, { recursive: true, mode: 0o711 });
  chmodSync(root, 0o711);
  const runDir = mkdtempSync(path.join(root, 'run-'));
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

function startConfined(
  runDir: string,
  scenario: string,
  evidenceRoot: string,
  slotIndex: number | null,
) {
  const logs = { stdout: '', stderr: '' };
  const uid = Number(execFileSync('id', ['-u'], { encoding: 'utf8' }).trim());
  const gid = Number(execFileSync('id', ['-g'], { encoding: 'utf8' }).trim());
  const inner = distPath('inner.js');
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
      process.execPath,
      inner,
      runDir,
      scenario,
      evidenceRoot,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], env: confinedEnv() },
  );
  child.stdout?.on('data', (chunk: Buffer) => {
    logs.stdout += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    logs.stderr += chunk.toString();
  });
  const mapped = waitForChild(child.pid ?? 0);
  const ids = subordinateMap(slotIndex);
  execFileSync('newuidmap', [
    String(mapped),
    '0',
    String(uid),
    '1',
    '1',
    String(ids.hostStart),
    String(ids.count),
  ]);
  execFileSync('newgidmap', [
    String(mapped),
    '0',
    String(gid),
    '1',
    '1',
    String(ids.hostStart),
    String(ids.count),
  ]);
  writeFileSync(path.join(runDir, 'go'), '1');
  return { child, logs };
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
    const listed = execFileSync('ps', ['--ppid', String(parentPid), '-o', 'pid='], {
      encoding: 'utf8',
    }).trim();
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
