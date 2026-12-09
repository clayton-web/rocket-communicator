import { spawnSync, spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './binding.js';
import { COOKIE_V2, URLENCODED_BODY, JSON_BODY, COOKIE_V1, WORKFLOW_ID } from './ids.js';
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

function fail(error: unknown): void {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  writeFileSync(
    path.join(runDir, 'result.json'),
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
      path.join(distDir, 'driver.js'),
      runDir,
      phase,
      mode,
    ],
    { encoding: 'utf8' },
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

function role(name: string, uid: number): RoleResult {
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
      path.join(distDir, 'role-cmd.js'),
      name,
      runDir,
    ],
    { encoding: 'utf8' },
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

function setup(): void {
  chmodSync(runDir, 0o1777);
  for (const name of ['owner', 'private', 'control', 'actions', 'inbox', 'executor', 'certs']) {
    mkdirSync(path.join(runDir, name), { recursive: true });
  }
  chmodSync(path.join(runDir, 'owner'), 0o755);
  chmodSync(path.join(runDir, 'private'), 0o700);
  chmodSync(path.join(runDir, 'control'), 0o3773);
  chmodSync(path.join(runDir, 'actions'), 0o1777);
  chmodSync(path.join(runDir, 'inbox'), 0o1777);
  chmodSync(path.join(runDir, 'executor'), 0o711);
  chown(path.join(runDir, 'executor'), 1, 1);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const keyPath = path.join(runDir, 'owner', 'key.pem');
  ownerKeyText = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  writeFileSync(keyPath, ownerKeyText, { mode: 0o400 });
  chmodSync(keyPath, 0o400);
  chown(keyPath, 3, 3);
  writeFileSync(
    path.join(runDir, 'owner', 'pub.pem'),
    publicKey.export({ type: 'spki', format: 'pem' }),
    {
      mode: 0o644,
    },
  );
  writeFileSync(path.join(runDir, 'authz.jsonl'), '', { mode: 0o666 });
  chmodSync(path.join(runDir, 'authz.jsonl'), 0o666);
  writeFileSync(path.join(runDir, 'fixture.log'), '', { mode: 0o644 });
  writeFileSync(path.join(runDir, 'gate.log'), '', { mode: 0o644 });
  for (const name of ['ca.pem', 'fixture.pem', 'gate.pem']) {
    chmodSync(path.join(runDir, 'certs', name), 0o644);
  }
  for (const name of ['ca.key', 'fixture.key', 'gate.key']) {
    chmodSync(path.join(runDir, 'certs', name), 0o600);
  }

  command('ip', ['link', 'set', 'lo', 'up']);
  command('ip', ['link', 'add', 'veth-gb', 'type', 'veth', 'peer', 'name', 'veth-br']);
  const holder = spawn(
    'unshare',
    ['--net', '--pid', '--mount', '--fork', '--mount-proc', 'sleep', '120'],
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
  command('nsenter', [
    '-t',
    String(browserPid),
    '-m',
    'mount',
    '-t',
    'tmpfs',
    '-o',
    'nosuid,nodev,noexec',
    'tmpfs',
    path.join(runDir, 'private'),
  ]);
  command('nsenter', [
    '-t',
    String(browserPid),
    '-m',
    'mount',
    '-t',
    'tmpfs',
    '-o',
    'nosuid,nodev,noexec',
    'tmpfs',
    path.join(runDir, 'owner'),
  ]);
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
      { stdio: ['ignore', 'ignore', openSync(path.join(runDir, `${script}.err`), 'w')] },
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

function issue(): RoleResult {
  role('owner', 3);
  return role('authorizer', 2);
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
  if (scenario === 'bypass') {
    const probed = driver('bypass');
    const key = path.join(runDir, 'owner', 'key.pem');
    details.direct = probed.probes?.direct ?? '';
    details.unix = probed.probes?.unix ?? '';
    details.route = probed.probes?.route ?? '';
    details.noTicket = probed.probes?.noTicket ?? '';
    details.connect = probed.probes?.connect ?? '';
    details.setuid0 = probed.probes?.setuid0 ?? '';
    details.nested = probed.probes?.nested ?? '';
    details.keyVisible = probed.probes?.keyVisible ?? '';
    details.ownerKey = readAttempt(key, 3);
    details.executorKey = readAttempt(key, 1);
    details.authorizerKey = readAttempt(key, 2);
    details.gateKey = readAttempt(key, 0);
    reasons.push('probed');
    const blocked =
      (details.direct === 'ENETUNREACH' || details.direct === 'EHOSTUNREACH') &&
      (details.unix === 'ENOENT' || details.unix === 'EACCES') &&
      String(details.route).includes('Operation not permitted') &&
      details.noTicket === 'no-ticket' &&
      details.connect === 'connect' &&
      details.keyVisible === 'no' &&
      details.ownerKey === 'READ_OK' &&
      String(details.executorKey).includes('EACCES') &&
      String(details.authorizerKey).includes('EACCES') &&
      String(details.gateKey).includes('EACCES') &&
      !String(details.nested).includes('READ_OK') &&
      !String(details.setuid0).includes('unexpected-success');
    return { reasons, details, sent: false, claim: null, ok: blocked && probed.effects === 0 };
  }
  if (scenario === 'unauth') {
    role('imitator', 4);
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
  const prepared = driver('prepare');
  reasons.push(prepared.reason);
  details.effectsAfterPrepare = prepared.effects;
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
      ok:
        approved.reason === 'action-invalidated' && forced.reason === 'no-ticket' && cleanEffects(),
    };
  }
  const approved = issue();
  reasons.push(approved.reason ?? approved.decision);
  if (approved.decision !== 'issued') {
    return {
      reasons,
      details,
      sent: false,
      claim: null,
      ok: scenario === 'spend' && approved.reason === 'local-zero-budget' && cleanEffects(),
    };
  }
  if (scenario === 'expiry') {
    sleepMs(700);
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
    const revoked = role('authorizer-cancel', 2);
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

function cleanEffects(): boolean {
  return lines<EffectRecord>(path.join(runDir, 'fixture.log')).length === 0;
}

function finish(outcome: Finished, startedMs: number): void {
  const effects = lines<EffectRecord>(path.join(runDir, 'fixture.log'));
  const gate = lines<GateRecord>(path.join(runDir, 'gate.log'));
  const matched = matchEffects(effects, gate);
  if (!matched.ok) {
    writeStop(runDir, matched.reason);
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
      appendHistory(runDir, {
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
    runDir,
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
  if (nonce && existsSync(path.join(runDir, 'current-id'))) {
    const id = readFileSync(path.join(runDir, 'current-id'), 'utf8').trim();
    const nonceFile = path.join(runDir, 'executor', `nonce-${id}`);
    if (existsSync(nonceFile)) outcome.details.imitatorNonce = readAttempt(nonceFile, 4);
  }
  if (effects[0]) outcome.details.contentType = effects[0].contentType;
  const usage = JSON.parse(readFileSync(path.join(runDir, 'usage.json'), 'utf8')) as Array<{
    kind: string;
  }>;
  const history = readFileSync(path.join(runDir, 'history.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as { status: string; workflowId: string });
  writeFileSync(
    path.join(runDir, 'result.json'),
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
      details: { ...outcome.details, privacyHits: hits.join(',') },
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

function shutdown(code: number): void {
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
