import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  GUEST_SUBUID_COUNT,
  SLOT_UID_SPAN,
  slotWorkspacePaths,
  subordinateUidBlock,
} from '@aicaa/rocket-core';

/**
 * Cross-slot proof for the execution runtime's per-task directories and uid blocks.
 * Uid blocks come from /etc/subuid and gid blocks from /etc/subgid. Each slot's
 * gid block has the same 16-id shape inside the 64-id range as its uid block.
 */
export { GUEST_SUBUID_COUNT, SLOT_UID_SPAN };

export interface SubidRange {
  readonly user: string;
  readonly start: number;
  readonly count: number;
}

export function readSubid(file: string, user?: string): SubidRange {
  const name = user ?? execFileSync('id', ['-un'], { encoding: 'utf8' }).trim();
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((entry) => entry.startsWith(`${name}:`));
  if (!line) throw new Error(`no subordinate id range for ${name} in ${file}`);
  const [, start, count] = line.split(':');
  return { user: name, start: Number(start), count: Number(count) };
}

export function readSubuidRange(user?: string): SubidRange {
  return readSubid('/etc/subuid', user);
}

/** Host subordinate id where slot's namespace uid 1 begins. */
export function slotHostStart(slot: number, range: SubidRange = readSubuidRange()): number {
  return subordinateUidBlock(slot, range.start, range.count).hostStart;
}

/**
 * Host start and count for one map. A slot uses its 16-id block. The default
 * launch (no slot) keeps the original 4-id map, taken from that range's start.
 */
export function identityMap(
  slotIndex: number | null,
  range: SubidRange,
): { hostStart: number; count: number } {
  if (slotIndex === null) {
    if (range.count < 5) throw new Error('subordinate range is smaller than 5');
    return { hostStart: range.start + 1, count: 4 };
  }
  const block = subordinateUidBlock(slotIndex, range.start, range.count);
  return { hostStart: block.hostStart, count: block.count };
}

/** Per-task profile and run directories. Same shape as materializeSlotWorkspace. */
export function slotPaths(
  root: string,
  slot: number,
  taskId: string,
): { runDir: string; profileDir: string } {
  return slotWorkspacePaths(root, slot, taskId);
}

export interface SlotIsolation {
  readonly blockA: number;
  readonly blockB: number;
  readonly ownRun: string;
  readonly crossRun: string;
  readonly ownProfile: string;
  readonly crossProfile: string;
  readonly profilesDistinct: boolean;
  readonly runDirsDistinct: boolean;
}

/**
 * Map two 64-id blocks into one user namespace and prove slot A's executor
 * cannot read slot B's run directory or browser profile.
 */
export async function proveCrossSlotIsolation(root: string): Promise<SlotIsolation> {
  const users = readSubuidRange();
  const groups = readSubid('/etc/subgid');
  const blockA = slotHostStart(0, users);
  const blockB = slotHostStart(1, users);
  const gidA = slotHostStart(0, groups);
  const gidB = slotHostStart(1, groups);
  if (gidB !== gidA + SLOT_UID_SPAN) {
    throw new Error('subgid blocks are not the same shape as subuid blocks');
  }
  mkdirSync(root, { recursive: true, mode: 0o755 });
  const paths = {
    a: slotPaths(root, 0, 'a'),
    b: slotPaths(root, 1, 'b'),
  };
  const go = path.join(root, 'go');
  const resultPath = path.join(root, 'result.json');
  const script = `
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const root = process.argv[1];
const go = process.argv[2];
const resultPath = process.argv[3];
const paths = JSON.parse(process.argv[4]);
function sleep(ms) { const end = Date.now() + ms; while (Date.now() < end) {} }
while ((process.getuid?.() ?? -1) !== 0) sleep(20);
while (!fs.existsSync(go)) sleep(20);
function own(dir, uid, secret) {
  fs.mkdirSync(dir, { recursive: true });
  const file = dir + '/secret';
  fs.writeFileSync(file, secret);
  const id = uid + ':' + uid;
  const chown = spawnSync('chown', [id, file]);
  if (chown.status !== 0) throw new Error('chown file ' + file);
  const chmod = spawnSync('chmod', ['600', file]);
  if (chmod.status !== 0) throw new Error('chmod file ' + file);
  const chownDir = spawnSync('chown', [id, dir]);
  if (chownDir.status !== 0) throw new Error('chown dir ' + dir);
  const chmodDir = spawnSync('chmod', ['700', dir]);
  if (chmodDir.status !== 0) throw new Error('chmod dir ' + dir);
  return file;
}
const aRun = own(paths.a.runDir, 1, 'slot-a-run');
const bRun = own(paths.b.runDir, 17, 'slot-b-run');
const aProfile = own(paths.a.profileDir, 1, 'slot-a-profile');
const bProfile = own(paths.b.profileDir, 17, 'slot-b-profile');
function openParents(dir) {
  const parts = dir.split('/');
  spawnSync('chmod', ['755', parts.slice(0, -1).join('/')]);
  spawnSync('chmod', ['755', parts.slice(0, -2).join('/')]);
}
spawnSync('chmod', ['755', root]);
for (const dir of [paths.a.runDir, paths.a.profileDir, paths.b.runDir, paths.b.profileDir]) {
  openParents(dir);
}
function readAs(uid, file) {
  const result = spawnSync('setpriv', [
    '--reuid=' + uid, '--regid=' + uid, '--clear-groups',
    '--inh-caps=-all', '--bounding-set=-all', '--ambient-caps=-all',
    'cat', file,
  ], { encoding: 'utf8' });
  if (result.status === 0) return 'READ:' + result.stdout.trim();
  const text = (result.stderr || result.stdout || '').trim();
  return text.includes('EACCES') || text.includes('Permission denied') ? 'EACCES' : 'ERR:' + text;
}
const proof = {
  ownRun: readAs(1, aRun),
  crossRun: readAs(1, bRun),
  ownProfile: readAs(1, aProfile),
  crossProfile: readAs(1, bProfile),
  reverseRun: readAs(17, aRun),
};
for (const dir of [paths.a.runDir, paths.a.profileDir, paths.b.runDir, paths.b.profileDir]) {
  spawnSync('chown', ['0:0', dir + '/secret']);
  spawnSync('chmod', ['644', dir + '/secret']);
  spawnSync('chown', ['0:0', dir]);
  spawnSync('chmod', ['755', dir]);
}
fs.writeFileSync(resultPath, JSON.stringify(proof));
`;
  const logs = { stdout: '', stderr: '' };
  const child = spawn(
    'unshare',
    [
      '--user',
      '--fork',
      '--kill-child',
      process.execPath,
      '-e',
      script,
      root,
      go,
      resultPath,
      JSON.stringify(paths),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout?.on('data', (chunk: Buffer) => {
    logs.stdout += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    logs.stderr += chunk.toString();
  });
  const mapped = waitForChild(child.pid ?? 0);
  const uid = execFileSync('id', ['-u'], { encoding: 'utf8' }).trim();
  const gid = execFileSync('id', ['-g'], { encoding: 'utf8' }).trim();
  execFileSync('newuidmap', [
    String(mapped),
    '0',
    uid,
    '1',
    '1',
    String(blockA),
    String(SLOT_UID_SPAN),
    '17',
    String(blockB),
    String(SLOT_UID_SPAN),
  ]);
  execFileSync('newgidmap', [
    String(mapped),
    '0',
    gid,
    '1',
    '1',
    String(gidA),
    String(SLOT_UID_SPAN),
    '17',
    String(gidB),
    String(SLOT_UID_SPAN),
  ]);
  writeFileSync(go, '1');
  const finished = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(child.exitCode !== null), 15_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  if (!finished) {
    child.kill('SIGKILL');
    throw new Error(`slot isolation probe timed out\n${logs.stderr}\n${logs.stdout}`);
  }
  if (!existsSync(resultPath)) {
    throw new Error(
      `slot isolation probe produced no result (exit ${child.exitCode ?? 'none'})\n${logs.stderr}\n${logs.stdout}`,
    );
  }
  const parsed = JSON.parse(readFileSync(resultPath, 'utf8')) as {
    ownRun: string;
    crossRun: string;
    ownProfile: string;
    crossProfile: string;
    reverseRun: string;
  };
  if (parsed.reverseRun !== 'EACCES') {
    throw new Error(`slot B read slot A: ${parsed.reverseRun}`);
  }
  return {
    blockA,
    blockB,
    ownRun: parsed.ownRun,
    crossRun: parsed.crossRun,
    ownProfile: parsed.ownProfile,
    crossProfile: parsed.crossProfile,
    profilesDistinct: paths.a.profileDir !== paths.b.profileDir,
    runDirsDistinct: paths.a.runDir !== paths.b.runDir,
  };
}

function waitForChild(parentPid: number): number {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const listed = execFileSync('ps', ['--ppid', String(parentPid), '-o', 'pid='], {
      encoding: 'utf8',
    }).trim();
    const child = listed.split('\n')[0]?.trim();
    if (child) return Number(child);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  throw new Error('slot namespace child did not start');
}
