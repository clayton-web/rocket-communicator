import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleepMs } from './sleep.js';
import { stopFile } from './stop.js';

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

function subStart(): number {
  const user = execFileSync('id', ['-un'], { encoding: 'utf8' }).trim();
  const line = readFileSync('/etc/subuid', 'utf8')
    .split('\n')
    .find((entry) => entry.startsWith(`${user}:`));
  if (!line) throw new Error(`no subuid range for ${user}`);
  const [, start, count] = line.split(':');
  if (Number(count) < 5) throw new Error('subuid range is smaller than 5');
  return Number(start);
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
  options: { evidenceRoot?: string; scenarioFile?: Record<string, string | number> } = {},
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
      options.evidenceRoot ?? '',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const mapped = waitForChild(child.pid ?? 0);
  execFileSync('newuidmap', [
    String(mapped),
    '0',
    String(uid),
    '1',
    '1',
    String(subStart() + 1),
    '4',
  ]);
  execFileSync('newgidmap', [
    String(mapped),
    '0',
    String(gid),
    '1',
    '1',
    String(subStart() + 1),
    '4',
  ]);
  writeFileSync(path.join(runDir, 'go'), '1');
  const finished = await waitExit(child, 180_000);
  if (!finished) {
    child.kill('SIGKILL');
    return fail(scenario, `timed out\n${stderr.slice(-2000)}`);
  }
  const resultPath = path.join(runDir, 'verdict', 'result.json');
  if (!existsSync(resultPath))
    return fail(scenario, `no result\n${stderr.slice(-2000)}\n${stdout.slice(-2000)}`);
  const parsed = JSON.parse(readFileSync(resultPath, 'utf8')) as LaunchResult;
  if (parsed.error && stderr) parsed.error = `${parsed.error}\n${stderr.slice(-1000)}`;
  return { ...parsed, runDir };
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
