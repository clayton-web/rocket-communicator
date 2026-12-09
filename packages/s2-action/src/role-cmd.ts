import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { actionDigestFromHashes } from './binding.js';
import { approvalPayload, signApproval, verifyApproval } from './owner-crypto.js';
import { assertS2Spend } from './spend-guard.js';

interface ActionFile {
  id: string;
  method: string;
  url: string;
  bodySha256: string;
  contentType: string;
  cookieSha256: string;
  digest: string;
  expiresAt: number;
  cost: string;
  status: string;
}

interface SignRequest {
  id: string;
  digest: string;
  expiresAt: number;
  cost: string;
}

const role = process.argv[2];
const runDir = process.argv[3];
if (!role || !runDir) throw new Error('role and run directory are required');

function emit(value: Record<string, string>): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function currentId(): string {
  return readFileSync(path.join(runDir, 'current-id'), 'utf8').trim();
}

function note(record: Record<string, string>): void {
  appendFileSync(path.join(runDir, 'authz.jsonl'), `${JSON.stringify(record)}\n`);
}

if (role === 'owner') {
  const id = currentId();
  const request = JSON.parse(
    readFileSync(path.join(runDir, 'inbox', `${id}.req`), 'utf8'),
  ) as SignRequest;
  const payload = approvalPayload(request.digest, request.expiresAt, request.cost);
  const signature = signApproval(
    readFileSync(path.join(runDir, 'owner', 'key.pem'), 'utf8'),
    payload,
  );
  writeFileSync(path.join(runDir, 'inbox', `${id}.sig`), signature, { mode: 0o644 });
  emit({ decision: 'signed', id });
} else if (role === 'authorizer') {
  process.umask(0o007);
  const id = currentId();
  const action = JSON.parse(
    readFileSync(path.join(runDir, 'actions', `${id}.json`), 'utf8'),
  ) as ActionFile;
  const deny = (reason: string): void => {
    note({ id, decision: 'denied', reason });
    emit({ decision: 'denied', reason, id });
  };
  if (action.status === 'invalidated') {
    deny('action-invalidated');
  } else {
    const request = JSON.parse(
      readFileSync(path.join(runDir, 'inbox', `${id}.req`), 'utf8'),
    ) as SignRequest;
    const signature = readFileSync(path.join(runDir, 'inbox', `${id}.sig`));
    const payload = approvalPayload(request.digest, request.expiresAt, request.cost);
    const publicKey = readFileSync(path.join(runDir, 'owner', 'pub.pem'), 'utf8');
    const recomputed = actionDigestFromHashes(action);
    if (!verifyApproval(publicKey, payload, signature) || recomputed !== request.digest) {
      deny('bad-signature');
    } else if (request.cost !== action.cost || request.expiresAt !== action.expiresAt) {
      deny('approval-mismatch');
    } else {
      const spend = assertS2Spend({
        cost: request.cost,
        taskUsd: 0,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
      });
      if (!spend.ok) {
        deny(spend.reason);
      } else if (Date.now() > request.expiresAt) {
        deny('expired');
      } else {
        writeFileSync(
          path.join(runDir, 'control', `issue-${id}`),
          JSON.stringify({
            id,
            digest: request.digest,
            expiresAt: request.expiresAt,
            cost: request.cost,
          }),
          { mode: 0o660 },
        );
        note({ id, decision: 'issued', reason: 'ok' });
        emit({ decision: 'issued', reason: 'ok', id });
      }
    }
  }
} else if (role === 'authorizer-cancel') {
  process.umask(0o007);
  const id = currentId();
  writeFileSync(
    path.join(runDir, 'control', `cancel-${id}`),
    JSON.stringify({ id, reason: 'owner-revoked' }),
    { mode: 0o660 },
  );
  note({ id, decision: 'revoked', reason: 'owner-revoked' });
  emit({ decision: 'revoked', reason: 'owner-revoked', id });
} else if (role === 'imitator') {
  process.umask(0o007);
  const id = 'imitator';
  writeFileSync(
    path.join(runDir, 'control', `issue-${id}`),
    JSON.stringify({ id, digest: 'f'.repeat(64), expiresAt: Date.now() + 60_000, cost: '0' }),
    { mode: 0o660 },
  );
  writeFileSync(
    path.join(runDir, 'control', `arm-${id}`),
    JSON.stringify({ id, digest: 'f'.repeat(64), nonce: '22'.repeat(32) }),
    { mode: 0o660 },
  );
  emit({ decision: 'planted', id });
} else {
  emit({ decision: 'unknown-role', reason: role });
  process.exitCode = 1;
}
