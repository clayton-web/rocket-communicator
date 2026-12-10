import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { ACTION_TTL_MS, isActionId, OWNER_UID } from './ids.js';
import { evaluateOwnerApproval } from './owner-approval.js';
import { replayFileName } from './owner-signature.js';
import { approvalPayload, signApproval } from './owner-crypto.js';
import { assertS2Budget, assertS2Spend } from './spend-guard.js';

interface SignRequest {
  id: string;
  digest: string;
  expiresAt: number;
  cost: string;
}

const role = process.argv[2];
const runDir = process.argv[3];
const actionId = process.argv[4];
if (!role || !runDir) throw new Error('role and run directory are required');

function emit(value: Record<string, string>): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function readPrepared(dir: string, id: string): { digest: string } | null {
  const opened = readOwnerFile(path.join(dir, 'executor', `expect-${id}`));
  if (!opened) return null;
  try {
    const parsed = JSON.parse(opened.text) as { id?: string; digest?: string };
    if (parsed.id !== id || !parsed.digest) return null;
    return { digest: parsed.digest };
  } catch {
    return null;
  }
}

function readOwnerFile(full: string): { uid: number; text: string } | null {
  let fd: number | null = null;
  try {
    if (!lstatSync(full).isFile()) return null;
    fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    return { uid: stat.uid, text: readFileSync(fd, 'utf8') };
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

if (role === 'owner') {
  if (!actionId || !isActionId(actionId)) {
    emit({ decision: 'denied', reason: 'bad-id', id: actionId ?? '' });
    process.exit(0);
  }
  const openedRequest = readOwnerFile(path.join(runDir, 'inbox', `${actionId}.req`));
  if (!openedRequest) {
    emit({ decision: 'denied', reason: 'bad-request', id: actionId });
    process.exit(0);
  }
  let request: SignRequest;
  try {
    request = JSON.parse(openedRequest.text) as SignRequest;
  } catch {
    emit({ decision: 'denied', reason: 'bad-request', id: actionId });
    process.exit(0);
  }
  if (request.id !== actionId) {
    emit({ decision: 'denied', reason: 'bad-id', id: actionId });
    process.exit(0);
  }
  const payload = approvalPayload({
    id: request.id,
    digest: request.digest,
    expiresAt: request.expiresAt,
    cost: request.cost,
    approvalNonce: randomBytes(32).toString('hex'),
  });
  const signature = signApproval(
    readFileSync(path.join(runDir, 'owner', 'key.pem'), 'utf8'),
    payload,
  );
  writeFileSync(
    path.join(runDir, 'approvals', `${actionId}.json`),
    JSON.stringify({ payload, signature: signature.toString('base64') }),
    { mode: 0o444 },
  );
  emit({ decision: 'signed', id: request.id });
} else if (role === 'install-approval') {
  if (!actionId || !isActionId(actionId)) {
    emit({ decision: 'denied', reason: 'bad-id', id: actionId ?? '' });
    process.exit(0);
  }
  let staged: { payload?: string; signature?: string };
  try {
    staged = JSON.parse(readFileSync(path.join(runDir, 'staged-approval.json'), 'utf8')) as {
      payload?: string;
      signature?: string;
    };
  } catch {
    staged = {};
  }
  if (!staged.payload || !staged.signature) {
    emit({ decision: 'denied', reason: 'bad-approval', id: actionId });
    process.exit(0);
  }
  const approvalPath = path.join(runDir, 'approvals', `${actionId}.json`);
  if (existsSync(approvalPath)) unlinkSync(approvalPath);
  writeFileSync(
    approvalPath,
    JSON.stringify({ payload: staged.payload, signature: staged.signature }),
    { mode: 0o444 },
  );
  chmodSync(approvalPath, 0o444);
  emit({ decision: 'installed', id: actionId });
} else if (role === 'authorizer') {
  if (!actionId || !isActionId(actionId)) {
    emit({ decision: 'denied', reason: 'bad-id', id: actionId ?? '' });
    process.exit(0);
  }
  process.umask(0o007);
  const deny = (reason: string): void => {
    emit({ decision: 'denied', reason, id: actionId });
  };
  const opened = readOwnerFile(path.join(runDir, 'approvals', `${actionId}.json`));
  if (!opened || opened.uid !== OWNER_UID) {
    deny('untrusted-approval');
  } else {
    let body: { payload?: string; signature?: string };
    try {
      body = JSON.parse(opened.text) as typeof body;
    } catch {
      body = {};
    }
    const payload = body.payload ?? '';
    const signature = Buffer.from(body.signature ?? '', 'base64');
    const publicKey = readFileSync(path.join(runDir, 'owner', 'pub.pem'), 'utf8');
    const prepared = readPrepared(runDir, actionId);
    const decision = evaluateOwnerApproval({
      publicKeyPem: publicKey,
      payload,
      signature,
      actionId,
      expectedDigest: prepared?.digest ?? '',
      now: Date.now(),
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set(),
    });
    if (!decision.ok) {
      deny(decision.reason);
    } else {
      const claims = decision.claims;
      const taskLimit = process.env.S2_TASK_LIMIT_USD;
      const monthLimit = process.env.S2_MONTH_LIMIT_USD;
      const limits =
        (taskLimit === undefined || taskLimit === '') &&
        (monthLimit === undefined || monthLimit === '')
          ? undefined
          : {
              taskLimitUsd: taskLimit === undefined || taskLimit === '' ? null : Number(taskLimit),
              monthLimitUsd:
                monthLimit === undefined || monthLimit === '' ? null : Number(monthLimit),
            };
      const spend = assertS2Spend({
        cost: claims.cost,
        taskUsd: Number(process.env.S2_TASK_USD ?? '0'),
        organizationMonthUsd: Number(process.env.S2_ORG_USD ?? '0'),
        globalMonthUsd: Number(process.env.S2_GLOBAL_USD ?? '0'),
        limits,
      });
      const budget = assertS2Budget({
        steps: 1,
        aiTokens: 0,
        durationMs: 1,
        retries: 0,
        estimatedCostUsd: 0,
      });
      if (!spend.ok) {
        deny(spend.reason);
      } else if (!budget.ok) {
        deny(budget.reason);
      } else {
        const issuedName = replayFileName(claims.id, claims.approvalNonce);
        if (!issuedName) {
          deny('bad-signature');
        } else {
          const issuedPath = path.join(runDir, 'issued', issuedName);
          try {
            writeFileSync(issuedPath, JSON.stringify({ id: claims.id, digest: claims.digest }), {
              flag: 'wx',
              mode: 0o644,
            });
            chmodSync(issuedPath, 0o644);
          } catch (error) {
            deny(
              (error as NodeJS.ErrnoException).code === 'EEXIST'
                ? 'already-issued'
                : 'issue-failed',
            );
            process.exit(0);
          }
          try {
            writeFileSync(
              path.join(runDir, 'control', `issue-${claims.id}`),
              JSON.stringify({
                id: claims.id,
                digest: claims.digest,
                expiresAt: claims.expiresAt,
                cost: claims.cost,
              }),
              { flag: 'wx', mode: 0o660 },
            );
          } catch (error) {
            try {
              unlinkSync(issuedPath);
            } catch {
              // The ticket file must not outlive a denied issue.
            }
            deny(
              (error as NodeJS.ErrnoException).code === 'EEXIST'
                ? 'already-issued'
                : 'issue-failed',
            );
            process.exit(0);
          }
          emit({ decision: 'issued', reason: 'ok', id: claims.id, digest: claims.digest });
        }
      }
    }
  }
} else if (role === 'authorizer-cancel') {
  if (!actionId || !isActionId(actionId)) {
    emit({ decision: 'denied', reason: 'bad-id', id: actionId ?? '' });
    process.exit(0);
  }
  process.umask(0o007);
  writeFileSync(
    path.join(runDir, 'control', `cancel-${actionId}`),
    JSON.stringify({ id: actionId, reason: 'owner-revoked' }),
    { flag: 'wx', mode: 0o660 },
  );
  emit({ decision: 'revoked', reason: 'owner-revoked', id: actionId });
} else {
  emit({ decision: 'unknown-role', reason: role });
  process.exitCode = 1;
}
