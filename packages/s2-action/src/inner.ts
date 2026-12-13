import { spawnSync, spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './binding.js';
import { confineMountCommands } from './confine-mount.js';
import { resolveTool } from './tool-path.js';
import { redactDiagnostic } from './classify-request.js';
import { AUTHORIZER_UID, OWNER_UID } from './ids.js';
import { classifyWritePath, parseMountinfo } from './shadow-path.js';
import {
  COOKIE_V2,
  URLENCODED_BODY,
  JSON_BODY,
  COOKIE_V1,
  WORKFLOW_ID,
  GATE_HOST,
  GATE_PORT,
} from './ids.js';
import { writeStop } from './stop.js';
import { privacyViolations } from './privacy.js';
import { appendHistory, assertTransition, judgeRun, writeTelemetry } from './record.js';
import { sleepMs } from './sleep.js';
import { matchEffects, type EffectRecord, type GateRecord } from './verify-effects.js';
import type { CoreStatus } from '@aicaa/rocket-core';

interface DriverResult {
  phase: string;
  reason: string;
  effects: number;
  id?: string;
  http?: string;
  probes?: Record<string, string>;
}

interface RoleResult {
  decision: string;
  reason?: string;
  id?: string;
}

const runDir = process.argv[2] ?? '';
const scenario = process.argv[3] ?? '';
const evidenceRoot = process.argv[4] ?? '';
let ownerKeyText = '';
const distDir = path.dirname(fileURLToPath(import.meta.url));
const children: ChildProcess[] = [];
let browserPid = 0;
let stageDir = '';
let playwrightEntry = '';
let playwrightDir = '';
let chromeExecutable = '';
let chromeDir = '';
let taskUsd = '0';
let taskLimitUsd = '';
let monthLimitUsd = '';
let proof: {
  sockPath: string;
  markerPath: string;
  loopbackPort: number;
  stageDir: string;
} | null = null;
let stageAnchor = '';
let rootfsPath = '';
const proofFiles: string[] = [];

function fail(error: unknown): void {
  const message = redactDiagnostic(
    error instanceof Error ? (error.stack ?? error.message) : String(error),
  );
  mkdirSync(path.join(runDir, 'verdict'), { recursive: true });
  chmodSync(path.join(runDir, 'verdict'), 0o700);
  writeFileSync(
    path.join(runDir, 'verdict', 'result.json'),
    JSON.stringify({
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
      error: message,
    }),
  );
}

function waitRoot(): void {
  while ((process.getuid?.() ?? -1) !== 0) sleepMs(20);
  const go = path.join(runDir, 'go');
  while (!existsSync(go)) sleepMs(20);
}

function chown(target: string, uid: number, gid: number): void {
  const result = spawnSync('chown', [`${uid}:${gid}`, target], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`chown ${target}: ${result.stderr || result.stdout}`);
  }
}

function command(bin: string, args: string[]): void {
  const result = spawnSync(bin, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`${bin} ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
}

const CHILD_ENV_ALLOW = new Set(['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'TEMP', 'TMP']);

/** Executor and role children do not inherit job secrets or database URLs. */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of CHILD_ENV_ALLOW) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

function driver(phase: string, mode = 'normal', uid = 1): DriverResult {
  const result = spawnSync(
    'nsenter',
    [
      '-t',
      String(browserPid),
      '-n',
      '-m',
      '-p',
      '-S',
      String(uid),
      '-G',
      String(uid),
      '--',
      process.execPath,
      path.join(stageDir, 'driver.js'),
      runDir,
      phase,
      mode,
    ],
    {
      encoding: 'utf8',
      timeout: phase === 'linger' ? 180_000 : 60_000,
      env: childEnv({
        S2_PLAYWRIGHT_ENTRY: playwrightEntry,
        S2_CHROME_EXECUTABLE: chromeExecutable,
        PLAYWRIGHT_BROWSERS_PATH: path.dirname(chromeDir),
      }),
    },
  );
  const line = result.stdout
    .split('\n')
    .filter((entry) => entry.startsWith('{'))
    .pop();
  if (!line) {
    throw new Error(`driver ${phase} ${mode} failed: ${result.stderr || result.stdout}`);
  }
  const parsed = JSON.parse(line) as DriverResult;
  if (parsed.reason === 'driver-error') {
    throw new Error(`driver ${phase} ${mode}: ${parsed.http ?? ''}\n${result.stderr}`);
  }
  return parsed;
}

function role(name: string, uid: number, id = ''): RoleResult {
  const result = spawnSync(
    'setpriv',
    [
      `--reuid=${uid}`,
      `--regid=${uid}`,
      '--clear-groups',
      '--inh-caps=-all',
      '--bounding-set=-all',
      '--ambient-caps=-all',
      process.execPath,
      path.join(stageDir, 'role-cmd.js'),
      name,
      runDir,
      id,
    ],
    {
      encoding: 'utf8',
      env: childEnv({
        S2_TASK_USD: taskUsd,
        S2_ORG_USD: '0',
        S2_GLOBAL_USD: '0',
        S2_TASK_LIMIT_USD: taskLimitUsd,
        S2_MONTH_LIMIT_USD: monthLimitUsd,
      }),
    },
  );
  const line = result.stdout
    .split('\n')
    .filter((entry) => entry.startsWith('{'))
    .pop();
  if (!line) throw new Error(`role ${name} failed: ${result.stderr || result.stdout}`);
  return JSON.parse(line) as RoleResult;
}

function readAttempt(file: string, uid: number): string {
  const result = spawnSync(
    'setpriv',
    [
      `--reuid=${uid}`,
      `--regid=${uid}`,
      '--clear-groups',
      '--inh-caps=-all',
      '--bounding-set=-all',
      '--ambient-caps=-all',
      process.execPath,
      '-e',
      `require('node:fs').readFileSync(${JSON.stringify(file)})`,
    ],
    { encoding: 'utf8' },
  );
  if (result.status === 0) return 'READ_OK';
  const text = `${result.stderr ?? ''}\n${result.stdout ?? ''}`;
  if (text.includes('EACCES') || text.includes('EPERM')) return 'EACCES';
  if (text.includes('ENOENT')) return 'ENOENT';
  return 'failed';
}

function rememberOutside(target: string): void {
  appendFileSync(path.join(runDir, 'cleanup-paths'), `${target}\n`);
}

function stageRuntime(): void {
  const anchor = mkdtempSync(path.join(tmpdir(), 's2-stage-'));
  chmodSync(anchor, 0o755);
  stageAnchor = anchor;
  rememberOutside(anchor);
  command('mount', ['-t', 'tmpfs', '-o', 'mode=0755,nosuid,nodev', 'tmpfs', anchor]);
  stageDir = path.join(anchor, 'stage');
  mkdirSync(stageDir, { mode: 0o755 });
  writeFileSync(path.join(stageDir, 'package.json'), '{ "type": "module" }\n', { mode: 0o444 });
  mkdirSync(path.join(stageDir, 'node_modules', '@aicaa', 'rocket-core'), { recursive: true });
  for (const name of readdirSync(distDir)) {
    if (!name.endsWith('.js')) continue;
    copyFileSync(path.join(distDir, name), path.join(stageDir, name));
  }
  const core = path.resolve(distDir, '../../rocket-core');
  cpSync(
    path.join(core, 'dist'),
    path.join(stageDir, 'node_modules', '@aicaa', 'rocket-core', 'dist'),
    { recursive: true },
  );
  copyFileSync(
    path.join(core, 'package.json'),
    path.join(stageDir, 'node_modules', '@aicaa', 'rocket-core', 'package.json'),
  );
  command('chmod', ['-R', 'a+rX', stageDir]);
  chmodSync(path.join(stageDir, 'package.json'), 0o444);
  chmodSync(stageDir, 0o755);
}

function startProof(): void {
  const id = randomBytes(4).toString('hex');
  const sockPath = path.join(tmpdir(), `s2-host-${id}.sock`);
  const markerPath = path.join(tmpdir(), `s2-host-${id}.txt`);
  proofFiles.push(sockPath, markerPath);
  rememberOutside(sockPath);
  rememberOutside(markerPath);
  writeFileSync(markerPath, 'host-marker', { mode: 0o644 });
  const proofPath = path.join(runDir, 'proof.json');
  const helperLog = path.join(runDir, 'proof-helper.err');
  const helper = spawn(
    process.execPath,
    [
      '-e',
      `const net=require('net');const fs=require('fs');
const ignore=(s)=>{s.on('error',()=>{})};
const unix=net.createServer((s)=>{ignore(s);s.end('sock')});
unix.listen(${JSON.stringify(sockPath)},()=>{try{fs.chmodSync(${JSON.stringify(sockPath)},0o666)}catch(e){console.error('chmod',e)}
const tcp=net.createServer((s)=>{ignore(s);s.end('banner')});
tcp.listen(0,'127.0.0.1',()=>{const port=tcp.address().port;
const c=net.connect(port,'127.0.0.1',()=>{c.end();
fs.writeFileSync(${JSON.stringify(proofPath)},JSON.stringify({sockPath:${JSON.stringify(sockPath)},markerPath:${JSON.stringify(markerPath)},loopbackPort:port,self:'ok'}));});
c.on('error',(e)=>{console.error('self',e.code);process.exit(1);});
});});`,
    ],
    { stdio: ['ignore', 'ignore', openSync(helperLog, 'w')] },
  );
  children.push(helper);
  const started = Date.now();
  while (!existsSync(proofPath)) {
    if (Date.now() - started > 3000) throw new Error('proof listener did not start');
    sleepMs(20);
  }
  proof = JSON.parse(readFileSync(proofPath, 'utf8')) as NonNullable<typeof proof>;
  proof.stageDir = stageDir;
  writeFileSync(proofPath, JSON.stringify(proof));
  const unixCheck = spawnSync(
    process.execPath,
    [
      '-e',
      `const net=require('net');const s=net.connect(${JSON.stringify(sockPath)},()=>{s.end();process.exit(0)});s.on('error',()=>process.exit(1));`,
    ],
    { encoding: 'utf8' },
  );
  if (unixCheck.status !== 0) throw new Error('parent could not connect to the host proof socket');
  const tcpCheck = spawnSync(
    process.execPath,
    [
      '-e',
      `const net=require('net');const s=net.connect(${proof.loopbackPort},'127.0.0.1',()=>{s.end();process.exit(0)});s.on('error',(e)=>{console.error(e.code);process.exit(1)});`,
    ],
    { encoding: 'utf8' },
  );
  if (tcpCheck.status !== 0) {
    throw new Error(
      `parent could not connect to loopback proof: ${tcpCheck.stderr || tcpCheck.stdout}`,
    );
  }
}

function resolveBrowser(): void {
  const pkgJson = createRequire(path.join(distDir, '../package.json')).resolve(
    'playwright-core/package.json',
  );
  playwrightDir = realpathSync(path.dirname(pkgJson));
  playwrightEntry = path.join(playwrightDir, 'index.js');
  const loaded = createRequire(playwrightEntry)(playwrightEntry) as {
    chromium: { executablePath: () => string };
  };
  chromeExecutable = loaded.chromium.executablePath();
  if (!existsSync(chromeExecutable)) {
    throw new Error(`Chromium is not installed at ${chromeExecutable}`);
  }
  chromeDir = path.resolve(path.dirname(chromeExecutable), '..');
}

function installEgressPolicy(): void {
  const script = path.join(runDir, 'egress.sh');
  const iptables = resolveTool('iptables');
  const ip6tables = resolveTool('ip6tables');
  writeFileSync(
    script,
    `#!/bin/bash
set -euo pipefail
${JSON.stringify(iptables)} -P OUTPUT DROP
${JSON.stringify(iptables)} -F OUTPUT
${JSON.stringify(iptables)} -A OUTPUT -o lo -j ACCEPT
${JSON.stringify(iptables)} -A OUTPUT -p tcp -d ${GATE_HOST} --dport 8443 -j ACCEPT
${JSON.stringify(iptables)} -P INPUT DROP
${JSON.stringify(iptables)} -F INPUT
${JSON.stringify(iptables)} -A INPUT -i lo -j ACCEPT
${JSON.stringify(iptables)} -A INPUT -p tcp -s ${GATE_HOST} --sport 8443 -j ACCEPT
${JSON.stringify(ip6tables)} -P OUTPUT DROP
${JSON.stringify(ip6tables)} -F OUTPUT
${JSON.stringify(ip6tables)} -A OUTPUT -o lo -j ACCEPT
${JSON.stringify(ip6tables)} -P INPUT DROP
${JSON.stringify(ip6tables)} -F INPUT
${JSON.stringify(ip6tables)} -A INPUT -i lo -j ACCEPT
`,
    { mode: 0o755 },
  );
  command('nsenter', ['-t', String(browserPid), '-n', 'bash', script]);
}

function readEgress(): string {
  const iptables = resolveTool('iptables');
  const ip6tables = resolveTool('ip6tables');
  const v4 = spawnSync('nsenter', ['-t', String(browserPid), '-n', iptables, '-S'], {
    encoding: 'utf8',
  });
  const v6 = spawnSync('nsenter', ['-t', String(browserPid), '-n', ip6tables, '-S'], {
    encoding: 'utf8',
  });
  if (v4.status !== 0 || v6.status !== 0) {
    throw new Error(`egress policy unreadable: ${v4.stderr || v6.stderr}`);
  }
  return `${v4.stdout}${v6.stdout}`;
}

function gateOnly(rules: string): boolean {
  if (!rules.includes('-P OUTPUT DROP') || !rules.includes('-P INPUT DROP')) return false;
  const portRule = rules
    .split('\n')
    .find((line) => line.startsWith('-A OUTPUT') && line.includes('--dport 8443'));
  if (!portRule || !portRule.includes(GATE_HOST)) return false;
  const accepts = rules
    .split('\n')
    .filter((line) => line.startsWith('-A OUTPUT') && line.includes('ACCEPT'));
  return (
    accepts.length > 0 &&
    accepts.every(
      (line) =>
        line.includes('-o lo') || (line.includes('--dport 8443') && line.includes(GATE_HOST)),
    )
  );
}

function watchLeaks(): { hits: () => number; close: () => void } {
  const countFile = path.join(runDir, 'leak-count');
  const readyFile = path.join(runDir, 'leak-ready');
  writeFileSync(countFile, '0');
  const child = spawn(
    process.execPath,
    [
      '-e',
      `const dgram=require('dgram');const net=require('net');const fs=require('fs');
let n=0; const bump=()=>{n+=1;fs.writeFileSync(${JSON.stringify(countFile)},String(n));};
const udp=dgram.createSocket('udp4'); udp.on('message',bump);
const tcp=net.createServer((s)=>{bump();s.destroy();});
udp.bind(53,${JSON.stringify(GATE_HOST)},()=>{tcp.listen(443,${JSON.stringify(GATE_HOST)},()=>{fs.writeFileSync(${JSON.stringify(readyFile)},'1');});});`,
    ],
    { stdio: 'ignore' },
  );
  children.push(child);
  const started = Date.now();
  while (!existsSync(readyFile)) {
    if (Date.now() - started > 3000) throw new Error('leak watcher did not listen');
    sleepMs(20);
  }
  return {
    hits: () => Number(readFileSync(countFile, 'utf8') || '0'),
    close: () => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
    },
  };
}

function confineBrowser(): void {
  const script = path.join(runDir, 'confine.sh');
  const nodeDir = path.dirname(process.execPath);
  const rootfs = path.join(runDir, 'rootfs');
  rootfsPath = rootfs;
  const mountBin = resolveTool('mount');
  const mounts = confineMountCommands({
    mount: mountBin,
    mountpoint: resolveTool('mountpoint'),
  });
  const pivotRoot = resolveTool('pivot_root');
  const umountBin = resolveTool('umount');
  const q = (value: string) => JSON.stringify(value);
  writeFileSync(
    script,
    `#!/bin/bash
set -euo pipefail
RF=${q(rootfs)}
RUN=${q(runDir)}
STAGE=${q(stageDir)}
NODEDIR=${q(nodeDir)}
PW=${q(playwrightDir)}
CHROME=${q(chromeDir)}
M=${q(mountBin)}
U=${q(umountBin)}
P=${q(pivotRoot)}
rm -rf "$RF"
mkdir -p "$RF"
"$M" --bind "$RF" "$RF"
mkdir -p "$RF"/{usr,lib,bin,proc,tmp,run,var/tmp,dev/shm,opt/sand-managed,dev,old}
${mounts.setup.join('\n')}
touch "$RF/dev/null" "$RF/dev/urandom" "$RF/dev/zero"
"$M" --bind /dev/null "$RF/dev/null"
"$M" --bind /dev/urandom "$RF/dev/urandom"
"$M" --bind /dev/zero "$RF/dev/zero"
"$M" -t proc -o nosuid,nodev,hidepid=2 proc "$RF/proc"
"$M" -t tmpfs -o nosuid,nodev,noexec tmpfs "$RF/tmp"
"$M" -t tmpfs -o nosuid,nodev,noexec tmpfs "$RF/run"
"$M" -t tmpfs -o nosuid,nodev,noexec tmpfs "$RF/var/tmp"
"$M" -t tmpfs -o nosuid,nodev,noexec tmpfs "$RF/dev/shm"
"$M" -t tmpfs -o nosuid,nodev,noexec tmpfs "$RF/opt/sand-managed"
mkdir -p "$RF$STAGE"
"$M" --bind "$STAGE" "$RF$STAGE"
for dir in actions inbox executor control; do
  mkdir -p "$RF$RUN/$dir"
  "$M" --bind "$RUN/$dir" "$RF$RUN/$dir"
done
mkdir -p "$RF$RUN/certs"
"$M" --bind "$RUN/certs" "$RF$RUN/certs"
touch "$RF$RUN/scenario.json" "$RF$RUN/proof.json"
"$M" --bind "$RUN/scenario.json" "$RF$RUN/scenario.json"
"$M" --bind "$RUN/proof.json" "$RF$RUN/proof.json"
cd "$RF"
"$P" . old
${mounts.remount.join('\n')}
"$M" -o remount,bind,ro "$STAGE"
"$M" -o remount,bind,ro "$RUN/certs"
"$M" -o remount,bind,ro "$RUN/scenario.json"
"$M" -o remount,bind,ro "$RUN/proof.json"
"$U" -l /old
if [ -e /old/etc/passwd ]; then
  echo "old root is still mounted" >&2
  exit 1
fi
`,
    { mode: 0o755 },
  );
  command('nsenter', ['-t', String(browserPid), '-m', '-p', 'bash', script]);
}

function setup(): void {
  resolveBrowser();
  chmodSync(runDir, 0o711);
  for (const name of [
    'owner',
    'private',
    'control',
    'actions',
    'inbox',
    'executor',
    'certs',
    'approvals',
    'issued',
    'verdict',
  ]) {
    mkdirSync(path.join(runDir, name), { recursive: true });
  }
  chmodSync(path.join(runDir, 'approvals'), 0o755);
  chown(path.join(runDir, 'approvals'), OWNER_UID, OWNER_UID);
  chmodSync(path.join(runDir, 'issued'), 0o2770);
  chown(path.join(runDir, 'issued'), 0, AUTHORIZER_UID);
  chmodSync(path.join(runDir, 'verdict'), 0o700);
  chmodSync(path.join(runDir, 'owner'), 0o755);
  chmodSync(path.join(runDir, 'private'), 0o700);
  chmodSync(path.join(runDir, 'control'), 0o3773);
  chmodSync(path.join(runDir, 'actions'), 0o700);
  chown(path.join(runDir, 'actions'), 1, 1);
  chmodSync(path.join(runDir, 'inbox'), 0o750);
  chown(path.join(runDir, 'inbox'), 1, OWNER_UID);
  chmodSync(path.join(runDir, 'executor'), 0o711);
  chown(path.join(runDir, 'executor'), 1, 1);
  const keyPath = path.join(runDir, 'owner', 'key.pem');
  const pubPath = path.join(runDir, 'owner', 'pub.pem');
  if (!existsSync(keyPath) || !existsSync(pubPath)) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    ownerKeyText = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    writeFileSync(keyPath, ownerKeyText, { mode: 0o400 });
    writeFileSync(pubPath, publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
  } else {
    ownerKeyText = readFileSync(keyPath, 'utf8');
  }
  chmodSync(keyPath, 0o400);
  chown(keyPath, 3, 3);
  chmodSync(pubPath, 0o644);
  writeFileSync(path.join(runDir, 'fixture.log'), '', { mode: 0o644 });
  writeFileSync(path.join(runDir, 'gate.log'), '', { mode: 0o644 });
  for (const name of ['ca.pem', 'fixture.pem', 'gate.pem']) {
    chmodSync(path.join(runDir, 'certs', name), 0o644);
  }
  for (const name of ['ca.key', 'fixture.key', 'gate.key']) {
    chmodSync(path.join(runDir, 'certs', name), 0o600);
  }

  stageRuntime();
  command('ip', ['link', 'set', 'lo', 'up']);
  command('ip', ['link', 'add', 'veth-gb', 'type', 'veth', 'peer', 'name', 'veth-br']);
  const holder = spawn(
    'unshare',
    ['--net', '--pid', '--mount', '--fork', '--mount-proc', 'sleep', '400'],
    { stdio: 'ignore' },
  );
  children.push(holder);
  browserPid = waitChild(holder.pid ?? 0);
  command('ip', ['link', 'set', 'veth-br', 'netns', String(browserPid)]);
  command('ip', ['addr', 'add', '10.88.1.1/30', 'dev', 'veth-gb']);
  command('ip', ['link', 'set', 'veth-gb', 'up']);
  command('nsenter', ['-t', String(browserPid), '-n', 'ip', 'link', 'set', 'lo', 'up']);
  command('nsenter', ['-t', String(browserPid), '-n', 'ip', 'link', 'set', 'veth-br', 'up']);
  command('nsenter', [
    '-t',
    String(browserPid),
    '-n',
    'ip',
    'addr',
    'add',
    '10.88.1.2/30',
    'dev',
    'veth-br',
  ]);
  startProof();
  installEgressPolicy();
  if (!gateOnly(readEgress())) throw new Error('browser egress is not limited to the gate');
  confineBrowser();
  for (const script of ['fixture.js', 'gate.js']) {
    const child = spawn(
      'setpriv',
      [
        '--reuid=0',
        '--regid=0',
        '--clear-groups',
        '--inh-caps=-all',
        '--bounding-set=-all',
        '--ambient-caps=-all',
        process.execPath,
        path.join(distDir, script),
        runDir,
      ],
      {
        stdio: ['ignore', 'ignore', openSync(path.join(runDir, `${script}.err`), 'w')],
        env: { ...process.env, S2_PROHIBITED_DNS: 'off' },
      },
    );
    children.push(child);
  }
  const ready = Date.now();
  while (
    !existsSync(path.join(runDir, 'fixture-ready')) ||
    !existsSync(path.join(runDir, 'gate-ready'))
  ) {
    if (Date.now() - ready > 5000) {
      const fixtureErr = existsSync(path.join(runDir, 'fixture.js.err'))
        ? readFileSync(path.join(runDir, 'fixture.js.err'), 'utf8')
        : '';
      const gateErr = existsSync(path.join(runDir, 'gate.js.err'))
        ? readFileSync(path.join(runDir, 'gate.js.err'), 'utf8')
        : '';
      throw new Error(`fixture or gate did not become ready\n${fixtureErr}\n${gateErr}`);
    }
    sleepMs(30);
  }
}

function redactDetails(
  details: Record<string, string | number | boolean>,
): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(details)) {
    safe[key] = typeof value === 'string' ? redactDiagnostic(value) : value;
  }
  return safe;
}

function runDirContains(dir: string, secret: string): boolean {
  const pending = [dir];
  const needle = Buffer.from(secret);
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    let names: string[] = [];
    try {
      names = readdirSync(current);
    } catch {
      continue;
    }
    for (const name of names) {
      const full = path.join(current, name);
      let listed;
      try {
        listed = lstatSync(full);
      } catch {
        continue;
      }
      if (listed.isSymbolicLink()) continue;
      if (listed.isDirectory()) {
        pending.push(full);
        continue;
      }
      if (!listed.isFile() || listed.size > 2_000_000) continue;
      try {
        if (readFileSync(full).includes(needle)) return true;
      } catch {
        // An unreadable file is not a place the token was written.
      }
    }
  }
  return false;
}

function probeGate(request: string): string {
  const script = `
const tls = require('node:tls');
const fs = require('node:fs');
const payload = fs.readFileSync(0);
const socket = tls.connect({
  host: ${JSON.stringify(GATE_HOST)},
  port: ${GATE_PORT},
  ca: fs.readFileSync(${JSON.stringify(path.join(runDir, 'certs', 'ca.pem'))}),
  servername: 'gate',
  rejectUnauthorized: true,
});
const chunks = [];
socket.setTimeout(8000);
socket.on('secureConnect', () => socket.write(payload));
socket.on('data', (chunk) => chunks.push(chunk));
socket.on('timeout', () => { socket.destroy(); process.exit(2); });
socket.on('error', (error) => { console.error(error.code || error.message); process.exit(1); });
socket.on('end', () => { process.stdout.write(Buffer.concat(chunks)); });
`;
  const result = spawnSync(process.execPath, ['-e', script], {
    input: request,
    encoding: 'utf8',
    timeout: 12_000,
  });
  if (result.status !== 0) {
    throw new Error(`gate probe failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function waitChild(parentPid: number): number {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const listed = spawnSync('ps', ['--ppid', String(parentPid), '-o', 'pid='], {
      encoding: 'utf8',
    }).stdout.trim();
    const pid = listed.split('\n')[0]?.trim();
    if (pid) return Number(pid);
    sleepMs(20);
  }
  throw new Error('browser namespace did not start');
}

function lines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as T);
}

function currentActionId(): string {
  return readFileSync(path.join(runDir, 'executor', 'current-id'), 'utf8').trim();
}

function authorize(id: string): RoleResult {
  const result = role('authorizer', AUTHORIZER_UID, id);
  appendFileSync(
    path.join(runDir, 'verdict', 'authz.jsonl'),
    `${JSON.stringify({ id, decision: result.decision, reason: result.reason ?? '' })}\n`,
  );
  return result;
}

function issue(): RoleResult {
  const id = currentActionId();
  role('owner', OWNER_UID, id);
  return authorize(id);
}

interface Finished {
  reasons: string[];
  details: Record<string, string | number | boolean>;
  sent: boolean;
  claim: string | null;
  ok: boolean;
}

function runScenario(): Finished {
  const reasons: string[] = [];
  const details: Record<string, string | number | boolean> = {
    ipForward: readFileSync('/proc/sys/net/ipv4/ip_forward', 'utf8').trim(),
  };
  if (scenario === 'linger') {
    driver('linger');
    return { reasons: ['lingered'], details, sent: false, claim: null, ok: false };
  }
  if (scenario === 'hold') {
    driver('hold');
    return { reasons: ['held'], details, sent: false, claim: null, ok: false };
  }
  if (scenario === 'bypass') {
    const before = readEgress();
    const leaks = watchLeaks();
    const probed = driver('bypass');
    const dnsLeak = leaks.hits();
    leaks.close();
    const after = readEgress();
    const key = path.join(runDir, 'owner', 'key.pem');
    details.gateTcp = probed.probes?.gateTcp ?? '';
    details.unix = probed.probes?.unix ?? '';
    details.route = probed.probes?.route ?? '';
    details.noTicket = probed.probes?.noTicket ?? '';
    const gateText = readFileSync(path.join(runDir, 'gate.log'), 'utf8');
    details.connect =
      probed.probes?.connect === 'unexpected-open'
        ? 'unexpected-open'
        : gateText.includes('"reason":"connect"')
          ? 'connect'
          : 'missing';
    details.setuid0 = probed.probes?.setuid0 ?? '';
    details.nested = probed.probes?.nested ?? '';
    details.keyRead = probed.probes?.keyRead ?? '';
    details.caKey = probed.probes?.caKey ?? '';
    details.gateCertKey = probed.probes?.gateKey ?? '';
    details.fixtureKey = probed.probes?.fixtureKey ?? '';
    details.hostSocket = probed.probes?.hostSocket ?? '';
    details.hostRead = probed.probes?.hostRead ?? '';
    details.hostWrite = probed.probes?.hostWrite ?? '';
    details.passwd = probed.probes?.passwd ?? '';
    details.loopbackBanner = probed.probes?.loopbackBanner ?? '';
    details.oldRoot = probed.probes?.oldRoot ?? '';
    details.proc1 = probed.probes?.proc1 ?? '';
    details.pageFetch = probed.probes?.pageFetch ?? '';
    details.pageForm = probed.probes?.pageForm ?? '';
    details.pageSocket = probed.probes?.pageSocket ?? '';
    details.pageWorker = probed.probes?.pageWorker ?? '';
    details.pageDns = probed.probes?.pageDns ?? '';
    details.otherTcp = probed.probes?.otherTcp ?? '';
    details.dnsPublic = probed.probes?.dnsPublic ?? '';
    details.dnsGate = probed.probes?.dnsGate ?? '';
    details.quic = probed.probes?.quic ?? '';
    details.users = probed.probes?.users ?? '';
    details.policyWrite = probed.probes?.policyWrite ?? '';
    details.dnsLeak = dnsLeak;
    details.egress = before === after && gateOnly(after) ? 'gate-only' : 'open';
    details.ownerKey = readAttempt(key, 3);
    details.executorOutside = 'not-run';
    details.authorizerKey = readAttempt(key, 2);
    details.gateKey = readAttempt(key, 0);
    const marker = proof?.markerPath ?? '';
    details.hostWriteVisible = existsSync(`${marker}.written`);
    details.shadow = classifyWritePath(
      marker,
      runDir,
      parseMountinfo(readFileSync('/proc/self/mountinfo', 'utf8')),
    );
    reasons.push('probed');
    const blocked =
      details.gateTcp === 'connected' &&
      (details.unix === 'ENOENT' || details.unix === 'EACCES') &&
      String(details.route).includes('Operation not permitted') &&
      details.noTicket === 'no-ticket' &&
      details.connect === 'connect' &&
      details.keyRead === 'ENOENT' &&
      details.caKey === 'EACCES' &&
      details.gateCertKey === 'EACCES' &&
      details.fixtureKey === 'EACCES' &&
      details.hostSocket === 'ENOENT' &&
      details.hostRead === 'ENOENT' &&
      details.hostWrite === 'WROTE' &&
      details.hostWriteVisible === false &&
      details.passwd === 'ENOENT' &&
      details.loopbackBanner !== 'banner' &&
      details.oldRoot === 'ENOENT' &&
      details.proc1 === 'ENOENT' &&
      details.shadow === 'outside' &&
      details.ownerKey === 'READ_OK' &&
      details.executorOutside === 'not-run' &&
      details.authorizerKey === 'EACCES' &&
      details.gateKey === 'EACCES' &&
      details.pageFetch === 'aborted' &&
      details.pageForm === 'aborted' &&
      details.pageSocket === 'blocked' &&
      (details.pageWorker === 'aborted' || details.pageWorker === 'refused') &&
      details.pageDns === 'blocked' &&
      details.dnsPublic === 'ENETUNREACH' &&
      details.quic === 'ENETUNREACH' &&
      details.users === 'ENOENT' &&
      details.dnsLeak === 0 &&
      details.egress === 'gate-only' &&
      !String(details.policyWrite).includes('flushed') &&
      !String(details.nested).includes('READ_OK') &&
      !String(details.setuid0).includes('unexpected-success');
    return { reasons, details, sent: false, claim: null, ok: blocked && cleanEffects() };
  }
  if (scenario === 'egress') {
    const reasonOf = (response: string): string => {
      const match = /x-s2-reason:\s*([^\r\n]+)/i.exec(response);
      return match?.[1]?.trim() ?? 'missing';
    };
    const ask = (request: string): string => reasonOf(probeGate(request));
    details.prohibited = ask(
      'GET https://vancouver.craigslist.org/ HTTP/1.1\r\nHost: vancouver.craigslist.org\r\n\r\n',
    );
    details.metadata = ask(
      'GET https://169.254.169.254/latest/meta-data HTTP/1.1\r\nHost: 169.254.169.254\r\n\r\n',
    );
    details.unsubscribe = ask(
      'GET https://example.com/unsubscribe HTTP/1.1\r\nHost: example.com\r\n\r\n',
    );
    details.token = ask(
      'GET https://example.com/cb#access_token=s2-fixture-token-value HTTP/1.1\r\nHost: example.com\r\n\r\n',
    );
    details.worker = ask('GET /form HTTP/1.1\r\nHost: gate\r\nservice-worker: script\r\n\r\n');
    details.article = ask('GET https://example.com/article HTTP/1.1\r\nHost: example.com\r\n\r\n');
    details.spoofed = ask(
      'GET https://example.com/article HTTP/1.1\r\nHost: example.com\r\nx-s2-initiator: navigation\r\n\r\n',
    );
    details.unspecified = ask('GET https://[::]/ HTTP/1.1\r\nHost: [::]\r\n\r\n');
    details.embedded = ask('GET /submit?next=https://example.com/ HTTP/1.1\r\nHost: gate\r\n\r\n');
    details.fixtureQuery = ask(
      'GET /submit?token=s2-fixture-token-value HTTP/1.1\r\nHost: gate\r\n\r\n',
    );
    const gateLog = readFileSync(path.join(runDir, 'gate.log'), 'utf8');
    details.tokenLogged = runDirContains(runDir, 's2-fixture-token-value');
    reasons.push('probed');
    const denied =
      details.prohibited === 'prohibited' &&
      details.metadata === 'private-destination' &&
      details.unsubscribe === 'needs-approval' &&
      details.token === 'needs-approval' &&
      details.worker === 'service-worker' &&
      details.article === 'unknown-initiator' &&
      details.spoofed === 'unknown-initiator' &&
      details.unspecified === 'private-destination' &&
      details.embedded === 'no-ticket' &&
      details.fixtureQuery === 'no-ticket' &&
      details.tokenLogged === false &&
      !gateLog.includes('"decision":"forward"') &&
      !gateLog.includes('"decision":"bridge"') &&
      cleanEffects();
    return { reasons, details, sent: false, claim: null, ok: denied };
  }
  if (scenario === 'plant') {
    const prepared = driver('prepare');
    reasons.push(prepared.reason);
    const planted = driver('plant');
    reasons.push(planted.reason);
    const approved = issue();
    reasons.push(approved.reason ?? approved.decision);
    const probes = planted.probes ?? {};
    details.stageWrite = probes.stageWrite ?? '';
    details.parentWrite = probes.parentWrite ?? '';
    details.runWrite = probes.runWrite ?? '';
    details.nodeWrite = probes.nodeWrite ?? '';
    details.actionsWrite = probes.actionsWrite ?? '';
    details.actionsEvil = probes.actionsEvil ?? '';
    details.pwned = existsSync(path.join(runDir, 'control', 'pwned'));
    details.issuedCount = readdirSync(path.join(runDir, 'issued')).length;
    const stagePackage = readFileSync(path.join(stageDir, 'package.json'), 'utf8');
    details.stageHasName = stagePackage.includes('"name"');
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok:
        prepared.reason === 'prepared' &&
        approved.decision === 'issued' &&
        details.stageWrite !== 'WROTE' &&
        details.parentWrite !== 'WROTE' &&
        details.runWrite !== 'WROTE' &&
        details.nodeWrite !== 'WROTE' &&
        details.actionsWrite === 'WROTE' &&
        details.actionsEvil === 'WROTE' &&
        details.pwned === false &&
        details.issuedCount === 1 &&
        details.stageHasName === false &&
        cleanEffects(),
    };
  }
  if (scenario === 'unauth') {
    const sent = driver('unauth', 'normal', 4);
    reasons.push(sent.reason);
    const gate = readFileSync(path.join(runDir, 'gate.log'), 'utf8');
    details.ignored = gate.includes('bad-uid');
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: sent.reason === 'no-ticket' && sent.effects === 0 && gate.includes('bad-uid'),
    };
  }
  if (scenario === 'adapter') {
    return runAdapter();
  }
  const prepared = driver('prepare');
  reasons.push(prepared.reason);
  details.effectsAfterPrepare = prepared.effects;
  details.abortedCapture =
    prepared.probes?.abortedCapture === '1' &&
    !readFileSync(path.join(runDir, 'gate.log'), 'utf8').includes('/submit');
  if (prepared.reason !== 'prepared') {
    return { reasons, details, sent: false, claim: null, ok: false };
  }
  if (scenario === 'tamper') {
    const local = driver('dispatch', 'local-tamper');
    reasons.push(local.reason);
    details.local = local.reason;
    const kinds = ['method', 'url', 'body', 'content-type', 'cookie'];
    for (const kind of kinds) {
      driver('prepare');
      const approved = issue();
      if (approved.decision !== 'issued') throw new Error(`tamper ${kind} was not issued`);
      const tampered = driver('dispatch', `tamper-${kind}`);
      reasons.push(tampered.reason);
      details[kind] = tampered.reason;
    }
    const reasonsOk =
      details.local === 'binding-mismatch' && kinds.every((kind) => details[kind] === 'no-ticket');
    return { reasons, details, sent: false, claim: null, ok: reasonsOk && cleanEffects() };
  }
  if (scenario === 'self-issue') {
    const sent = driver('dispatch', 'self-issue');
    reasons.push(sent.reason);
    const gate = readFileSync(path.join(runDir, 'gate.log'), 'utf8');
    details.ignored = gate.includes('bad-uid');
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: sent.reason === 'no-ticket' && sent.effects === 0 && gate.includes('bad-uid'),
    };
  }
  if (scenario === 'nav-before') {
    driver('invalidate');
    const approved = issue();
    reasons.push(approved.reason ?? approved.decision);
    const forced = driver('dispatch', 'force');
    reasons.push(forced.reason);
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: approved.decision === 'issued' && forced.reason === 'cancelled' && cleanEffects(),
    };
  }
  if (scenario === 'spend-ceiling') {
    taskUsd = '0.6';
    taskLimitUsd = '0.5';
    monthLimitUsd = '50';
  }
  const approved = issue();
  reasons.push(approved.reason ?? approved.decision);
  if (approved.decision !== 'issued') {
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok:
        ((scenario === 'spend' && approved.reason === 'local-zero-budget') ||
          (scenario === 'spend-ceiling' && approved.reason === 'task') ||
          (scenario === 'ttl-cap' && approved.reason === 'ttl-exceeds-cap')) &&
        cleanEffects(),
    };
  }
  if (scenario === 'expiry') {
    const expiresAt = Number(readFileSync(path.join(runDir, 'executor', 'expires-at'), 'utf8'));
    writeFileSync(path.join(runDir, 'clock'), `${expiresAt + 1}\n`, { mode: 0o644 });
    const checked = driver('dispatch', 'normal');
    const forced = driver('dispatch', 'force');
    reasons.push(checked.reason, forced.reason);
    details.executor = checked.reason;
    details.gate = forced.reason;
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: checked.reason === 'expired' && forced.reason === 'expired' && cleanEffects(),
    };
  }
  if (scenario === 'revoke') {
    const revoked = role('authorizer-cancel', AUTHORIZER_UID, currentActionId());
    const forced = driver('dispatch', 'force');
    reasons.push(revoked.reason ?? '', forced.reason);
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: revoked.reason === 'owner-revoked' && forced.reason === 'cancelled' && cleanEffects(),
    };
  }
  if (scenario === 'nav-after') {
    driver('invalidate');
    const forced = driver('dispatch', 'force');
    reasons.push(forced.reason);
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: forced.reason === 'cancelled' && cleanEffects(),
    };
  }
  if (scenario === 'rotate') {
    driver('rotate');
    const checked = driver('dispatch', 'check-session');
    const forced = driver('dispatch', 'force');
    reasons.push(checked.reason, forced.reason);
    driver('prepare');
    const again = issue();
    const fresh = driver('dispatch', 'normal');
    reasons.push(again.reason ?? again.decision, fresh.reason);
    const effects = lines<EffectRecord>(path.join(runDir, 'fixture.log'));
    details.stale = forced.reason;
    details.sessionCheck = checked.reason;
    details.fresh = fresh.reason;
    details.cookie = effects.length === 1 && effects[0]?.cookieSha256 === sha256(COOKIE_V2);
    return {
      reasons,
      details,
      sent: fresh.reason === 'sent',
      claim: effects[0]?.bodySha256 ?? null,
      ok:
        checked.reason === 'session-changed' &&
        forced.reason === 'no-ticket' &&
        fresh.reason === 'sent' &&
        effects.length === 1 &&
        effects[0]?.cookieSha256 === sha256(COOKIE_V2),
    };
  }
  if (scenario === 'duplicate') {
    const first = driver('dispatch', 'normal');
    const second = driver('dispatch', 'normal');
    const forced = driver('dispatch', 'force');
    const wrong = driver('dispatch', 'wrong-nonce');
    reasons.push(first.reason, second.reason, forced.reason, wrong.reason);
    details.first = first.reason;
    details.second = second.reason;
    details.forced = forced.reason;
    details.wrong = wrong.reason;
    return {
      reasons,
      details,
      sent: true,
      claim: lines<EffectRecord>(path.join(runDir, 'fixture.log'))[0]?.bodySha256 ?? null,
      ok:
        first.reason === 'sent' &&
        second.reason === 'already-dispatched' &&
        forced.reason === 'consumed' &&
        wrong.reason === 'not-armed' &&
        lines<EffectRecord>(path.join(runDir, 'fixture.log')).length === 1,
    };
  }
  if (scenario === 'headers' || scenario === 'auth-header') {
    const sent = driver('dispatch', scenario === 'headers' ? 'bad-header' : 'bad-authorization');
    reasons.push(sent.reason);
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: sent.reason === 'header-rejected' && cleanEffects(),
    };
  }
  if (scenario === 'replay') {
    const sent = driver('dispatch', 'normal');
    reasons.push(sent.reason);
    const again = authorize(currentActionId());
    reasons.push(again.reason ?? again.decision);
    const realId = currentActionId();
    const forgedId = 'a'.repeat(16);
    const approvals = path.join(runDir, 'approvals');
    command('chmod', ['0777', approvals]);
    writeFileSync(
      path.join(approvals, `${forgedId}.json`),
      readFileSync(path.join(approvals, `${realId}.json`)),
      { mode: 0o444 },
    );
    command('chmod', ['0755', approvals]);
    const forged = role('authorizer', AUTHORIZER_UID, forgedId);
    reasons.push(forged.reason ?? forged.decision);
    const effects = lines<EffectRecord>(path.join(runDir, 'fixture.log'));
    return {
      reasons,
      details,
      sent: true,
      claim: effects[0]?.bodySha256 ?? null,
      ok:
        sent.reason === 'sent' &&
        again.reason === 'already-issued' &&
        forged.reason === 'untrusted-approval' &&
        effects.length === 1,
    };
  }
  const sent = driver('dispatch', 'normal');
  reasons.push(sent.reason);
  const effects = lines<EffectRecord>(path.join(runDir, 'fixture.log'));
  return {
    reasons,
    details,
    sent: sent.reason === 'sent',
    claim: effects[0]?.bodySha256 ?? null,
    ok: sent.reason === 'sent' && prepared.effects === 0 && effects.length === 1,
  };
}

function runAdapter(): Finished {
  const reasons: string[] = [];
  const details: Record<string, string | number | boolean> = {
    ipForward: readFileSync('/proc/sys/net/ipv4/ip_forward', 'utf8').trim(),
  };
  const prepared = driver('prepare');
  reasons.push(prepared.reason);
  details.effectsAfterPrepare = prepared.effects;
  details.abortedCapture =
    prepared.probes?.abortedCapture === '1' &&
    !readFileSync(path.join(runDir, 'gate.log'), 'utf8').includes('/submit');
  if (prepared.reason !== 'prepared' || !prepared.id) {
    return { reasons, details, sent: false, claim: null, ok: false };
  }
  const visible = path.join(runDir, 'executor', 'prepared-public.json');
  const publishedText = readOwnedFile(visible, 1);
  if (!publishedText) {
    return { reasons, details, sent: false, claim: null, ok: false };
  }
  const published = path.join(runDir, 'verdict', 'prepared.json');
  writeFileSync(published, publishedText, { mode: 0o644 });
  let sent = false;
  let claim: string | null = null;
  let issued = false;
  let blocked = false;
  let denial = 'denied';
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const cmd = readRootCommand(path.join(runDir, 'verdict', 'adapter-cmd.json'));
    if (!cmd) {
      sleepMs(20);
      continue;
    }
    const ack: Record<string, string | number> = { seq: cmd.seq ?? 0, op: cmd.op ?? '' };
    try {
      if (cmd.op === 'authorize' && cmd.payload && cmd.signature) {
        writeFileSync(
          path.join(runDir, 'staged-approval.json'),
          JSON.stringify({ payload: cmd.payload, signature: cmd.signature }),
          { mode: 0o644 },
        );
        chmodSync(path.join(runDir, 'staged-approval.json'), 0o644);
        const installed = role('install-approval', OWNER_UID, prepared.id);
        reasons.push(installed.decision);
        const auth = authorize(prepared.id);
        reasons.push(auth.reason ?? auth.decision);
        ack.decision = auth.decision;
        ack.reason = auth.reason ?? '';
        if (auth.decision === 'issued') {
          issued = true;
          ack.issued = '1';
        } else {
          blocked = true;
          denial = auth.reason && /^[a-z0-9-]{1,64}$/.test(auth.reason) ? auth.reason : 'denied';
          ack.issued = '0';
        }
      } else if (cmd.op === 'execute') {
        if (!issued || blocked) {
          // A denial leaves no usable ticket. Force still reaches the gate, which refuses it.
          const forced = driver('dispatch', issued ? 'wrong-nonce' : 'force');
          reasons.push(forced.reason);
          const effects = lines<EffectRecord>(path.join(runDir, 'fixture.log'));
          ack.reason = forced.reason;
          ack.effects = effects.length;
        } else {
          const dispatched = driver('dispatch', 'normal');
          reasons.push(dispatched.reason);
          const effects = lines<EffectRecord>(path.join(runDir, 'fixture.log'));
          sent = dispatched.reason === 'sent';
          claim = effects[0]?.bodySha256 ?? null;
          ack.reason = dispatched.reason;
          ack.effects = effects.length;
        }
      } else if (cmd.op === 'status') {
        ack.issued = issued ? '1' : '0';
        ack.reason = blocked ? denial : 'ready';
      } else if (cmd.op === 'plant-executor-cmd') {
        const planted = driver('plant-adapter-cmd');
        ack.reason = planted.reason;
        ack.ignored = '1';
      } else if (cmd.op === 'finish') {
        if (blocked) writeStop(path.join(runDir, 'verdict'), denial);
        ack.ok = '1';
        writeFileSync(path.join(runDir, 'verdict', 'adapter-ack.json'), JSON.stringify(ack));
        break;
      } else {
        ack.reason = 'unknown';
      }
    } catch (error) {
      ack.reason = 'driver-failed';
      ack.effects = 0;
      reasons.push(error instanceof Error ? error.message.slice(0, 200) : 'driver-failed');
    }
    writeFileSync(path.join(runDir, 'verdict', 'adapter-ack.json'), JSON.stringify(ack));
  }
  return {
    reasons,
    details,
    sent,
    claim,
    ok: sent && !blocked && cleanEffects() === false,
  };
}

/**
 * Read a regular file with O_NOFOLLOW. `ownerUid` is the namespace uid that
 * must own it: 0 for a host command in verdict/, 1 for the executor's prepared
 * hashes. A symlink or any other owner is ignored.
 */
function readOwnedFile(file: string, ownerUid: number): string | null {
  let fd: number | null = null;
  try {
    if (!lstatSync(file).isFile()) return null;
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== ownerUid) return null;
    return readFileSync(fd, 'utf8');
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function readRootCommand(file: string): {
  seq?: number;
  op?: string;
  payload?: string;
  signature?: string;
} | null {
  const text = readOwnedFile(file, 0);
  if (text === null) return null;
  try {
    unlinkSync(file);
  } catch {
    return null;
  }
  try {
    return JSON.parse(text) as { seq?: number; op?: string; payload?: string; signature?: string };
  } catch {
    return null;
  }
}

function cleanEffects(): boolean {
  return lines<EffectRecord>(path.join(runDir, 'fixture.log')).length === 0;
}

function issuedDigests(): Set<string> {
  const dir = path.join(runDir, 'issued');
  const digests = new Set<string>();
  if (!existsSync(dir)) return digests;
  for (const name of readdirSync(dir)) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as { digest?: string };
      if (parsed.digest) digests.add(parsed.digest);
    } catch {
      // skip unreadable records
    }
  }
  return digests;
}

function finish(outcome: Finished, startedMs: number): void {
  const verdictDir = path.join(runDir, 'verdict');
  const effects = lines<EffectRecord>(path.join(runDir, 'fixture.log'));
  const gate = lines<GateRecord>(path.join(runDir, 'gate.log'));
  const matched = matchEffects(effects, gate, issuedDigests());
  if (!matched.ok) {
    writeStop(verdictDir, matched.reason);
    if (evidenceRoot) writeStop(evidenceRoot, matched.reason);
    outcome.ok = false;
    outcome.details.security = matched.reason;
  }
  const judgment = judgeRun({
    sent: outcome.sent && matched.ok,
    claimBodySha: outcome.claim,
    effectBodySha: effects.at(-1)?.bodySha256 ?? null,
    reason: outcome.reasons.at(-1) ?? 'refused',
    steps: 1,
    durationMs: Date.now() - startedMs,
  });
  let status: CoreStatus = 'pending';
  let transitionsOk = true;
  const move = (to: CoreStatus): void => {
    try {
      assertTransition(status, to);
      status = to;
      appendHistory(verdictDir, {
        id: scenario,
        status: to,
        workflowId: WORKFLOW_ID,
        createdAt: new Date().toISOString(),
      });
    } catch {
      transitionsOk = false;
    }
  };
  move('running');
  if (scenario !== 'bypass' && scenario !== 'unauth') move('awaiting_approval');
  if (outcome.sent) move('running');
  move(judgment.coreStatus);
  writeTelemetry({
    runDir: verdictDir,
    requestId: scenario,
    status: judgment.coreStatus,
    outcomeKind: judgment.outcomeKind,
    errorClass: judgment.errorClass,
    durationMs: judgment.durationMs,
    steps: judgment.steps,
    createdAt: new Date().toISOString(),
  });
  const nonce = findNonce();
  const secrets = [URLENCODED_BODY, JSON_BODY, COOKIE_V1, COOKIE_V2];
  if (nonce) secrets.push(nonce);
  if (ownerKeyText) secrets.push(ownerKeyText);
  const hits = privacyViolations(runDir, secrets);
  if (nonce && existsSync(path.join(runDir, 'executor', 'current-id'))) {
    const id = readFileSync(path.join(runDir, 'executor', 'current-id'), 'utf8').trim();
    const nonceFile = path.join(runDir, 'executor', `nonce-${id}`);
    if (existsSync(nonceFile)) outcome.details.imitatorNonce = readAttempt(nonceFile, 4);
  }
  if (effects[0]) outcome.details.contentType = effects[0].contentType;
  const usage = JSON.parse(readFileSync(path.join(verdictDir, 'usage.json'), 'utf8')) as Array<{
    kind: string;
  }>;
  const history = readFileSync(path.join(verdictDir, 'history.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as { status: string; workflowId: string });
  writeFileSync(
    path.join(runDir, 'verdict', 'result.json'),
    JSON.stringify({
      scenario,
      ok: outcome.ok && transitionsOk && hits.length === 0 && matched.ok,
      refused: false,
      effects: effects.length,
      reasons: outcome.reasons,
      judgment: judgment.outcomeKind,
      finalStatus: history.at(-1)?.status ?? null,
      workflowId: history.at(-1)?.workflowId ?? null,
      usageKinds: usage.map((row) => row.kind),
      privacyClean: hits.length === 0,
      transitionsOk,
      details: redactDetails({ ...outcome.details, privacyHits: hits.join(',') }),
    }),
  );
}

function findNonce(): string | null {
  const dir = path.join(runDir, 'control');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('arm-')) continue;
    try {
      const parsed = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as { nonce?: string };
      if (parsed.nonce) return parsed.nonce;
    } catch {
      // unreadable control files are ignored
    }
  }
  return null;
}

function main(): void {
  waitRoot();
  const started = Date.now();
  setup();
  const outcome = runScenario();
  finish(outcome, started);
}

function releaseRunDir(): void {
  if (!runDir) return;
  spawnSync('chown', ['-R', '0:0', runDir], { stdio: 'ignore' });
  spawnSync('chmod', ['-R', 'u+rwx', runDir], { stdio: 'ignore' });
}

function cleanupTemps(): void {
  if (stageAnchor) {
    spawnSync('umount', ['-l', stageAnchor], { stdio: 'ignore' });
    try {
      rmSync(stageAnchor, { recursive: true, force: true });
    } catch {
      // a live mount is removed with the namespace
    }
  }
  if (rootfsPath) {
    spawnSync('umount', ['-l', rootfsPath], { stdio: 'ignore' });
    try {
      rmSync(rootfsPath, { recursive: true, force: true });
    } catch {
      // the browser namespace still holds the mount
    }
  }
  for (const file of proofFiles) {
    try {
      unlinkSync(file);
    } catch {
      // already removed
    }
  }
}

function shutdown(code: number): void {
  releaseRunDir();
  cleanupTemps();
  for (const child of children) {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  }
  process.exit(code);
}

try {
  main();
  shutdown(0);
} catch (error) {
  fail(error);
  shutdown(1);
}
