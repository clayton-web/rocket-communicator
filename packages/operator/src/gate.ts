import { randomBytes } from 'node:crypto';
import {
  ACTION_TTL_MS,
  AUTHORIZER_UID,
  actionDigest,
  applyControls,
  assertS2Spend,
  decide,
  EXECUTOR_UID,
  GATE_UID,
  isActionId,
  matchEffects,
  parseApprovalPayload,
  sha256,
  verifyApproval,
  type Ticket,
} from '@aicaa/s2-action';
import type { HttpEffect } from './action.js';

export interface PreparedAction {
  readonly id: string;
  readonly digest: string;
  readonly expiresAt: number;
  readonly cost: '0';
  readonly summary: string;
}

export interface OwnerApproval {
  readonly payload: string;
  readonly signature: Uint8Array;
}

export interface SpendSnapshot {
  readonly taskUsd: number;
  readonly organizationMonthUsd: number;
  readonly globalMonthUsd: number;
}

export interface S2ActionPort {
  prepare(
    effect: HttpEffect,
    now: number,
  ): { ok: true; action: PreparedAction } | { ok: false; reason: string };
  authorize(
    id: string,
    approval: OwnerApproval,
    now: number,
  ): { ok: true } | { ok: false; reason: string };
  execute(id: string, now: number): Promise<{ ok: true } | { ok: false; reason: string }>;
  cancel(id: string, reason: string): void;
}

interface Stored {
  id: string;
  digest: string;
  expiresAt: number;
  cost: '0';
  effect: HttpEffect;
  summary: string;
  status: 'prepared' | 'authorized' | 'executed' | 'cancelled';
}

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

function copyEffect(effect: HttpEffect): HttpEffect | null {
  if (!/^[A-Z]{1,16}$/.test(effect.method)) return null;
  if (typeof effect.url !== 'string' || effect.url.length === 0 || effect.url.length > 2048) {
    return null;
  }
  if (/[\s\r\n]/.test(effect.url)) return null;
  let url: URL;
  try {
    url = new URL(effect.url);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    return null;
  }
  if (
    typeof effect.contentType !== 'string' ||
    effect.contentType.length > 200 ||
    /[\r\n]/.test(effect.contentType)
  ) {
    return null;
  }
  if (
    typeof effect.cookie !== 'string' ||
    effect.cookie.length > 4096 ||
    /[\r\n]/.test(effect.cookie)
  ) {
    return null;
  }
  if (!Buffer.isBuffer(effect.body) || effect.body.length > 1_000_000) return null;
  return {
    method: effect.method,
    url: effect.url,
    body: Buffer.from(effect.body),
    contentType: effect.contentType,
    cookie: effect.cookie,
  };
}

function summaryFor(effect: HttpEffect, digest: string): string {
  const url = new URL(effect.url);
  const text = `${effect.method} ${url.origin}${url.pathname} digest=${digest.slice(0, 12)}`;
  return text.length <= 500 ? text : text.slice(0, 500);
}

function clock(now: number): boolean {
  return Number.isInteger(now) && now >= 0 && now < 10_000_000_000_000;
}

/**
 * In-memory S2 gate. Tickets, digests, and the owner signature check are the
 * S2 primitives. Dispatch runs only after `decide` allows the armed ticket.
 */
export function createMemoryS2Gate(input: {
  readonly publicKeyPem: string;
  readonly dispatch: (effect: HttpEffect) => Promise<void>;
  readonly spend: SpendSnapshot;
}): S2ActionPort {
  const tickets = new Map<string, Ticket>();
  const stored = new Map<string, Stored>();
  const issued = new Set<string>();
  const usedSignatures = new Set<string>();
  const usedNonces = new Set<string>();

  return {
    prepare(effect, now) {
      const spend = assertS2Spend({ cost: '0', ...input.spend });
      if (!spend.ok) return fail(spend.reason);
      if (!clock(now)) return fail('clock');
      const frozen = copyEffect(effect);
      if (!frozen) return fail('effect');
      const bound = actionDigest({
        method: frozen.method,
        url: frozen.url,
        body: frozen.body,
        contentType: frozen.contentType,
        cookie: frozen.cookie,
      });
      const id = randomBytes(8).toString('hex');
      if (!isActionId(id)) return fail('id');
      const expiresAt = now + ACTION_TTL_MS;
      const summary = summaryFor(frozen, bound.digest);
      stored.set(id, {
        id,
        digest: bound.digest,
        expiresAt,
        cost: '0',
        effect: frozen,
        summary,
        status: 'prepared',
      });
      return {
        ok: true,
        action: { id, digest: bound.digest, expiresAt, cost: '0', summary },
      };
    },

    authorize(id, approval, now) {
      const record = stored.get(id);
      if (!record || record.status !== 'prepared') return fail('no-ticket');
      if (!clock(now) || record.expiresAt <= now) return fail('expired');
      const claims = parseApprovalPayload(approval.payload);
      if (!claims) return fail('approval');
      if (
        claims.id !== record.id ||
        claims.digest !== record.digest ||
        claims.expiresAt !== record.expiresAt ||
        claims.cost !== '0' ||
        claims.approvalNonce.length > 128
      ) {
        return fail('approval');
      }
      if (usedNonces.has(claims.approvalNonce)) return fail('reused-approval');
      const signature = Buffer.from(approval.signature);
      const signatureHash = sha256(signature);
      if (usedSignatures.has(signatureHash)) return fail('reused-approval');
      let verified = false;
      try {
        verified = verifyApproval(input.publicKeyPem, approval.payload, signature);
      } catch {
        verified = false;
      }
      if (!verified) return fail('approval');
      usedNonces.add(claims.approvalNonce);
      usedSignatures.add(signatureHash);
      applyControls(tickets, [
        {
          kind: 'issue',
          uid: AUTHORIZER_UID,
          id: record.id,
          digest: record.digest,
          expiresAt: record.expiresAt,
        },
      ]);
      issued.add(record.digest);
      record.status = 'authorized';
      return { ok: true };
    },

    async execute(id, now) {
      const record = stored.get(id);
      if (!record) return fail('no-ticket');
      if (record.status === 'executed') return fail('consumed');
      if (record.status !== 'authorized') return fail('not-armed');
      if (!clock(now)) return fail('clock');
      const again = actionDigest({
        method: record.effect.method,
        url: record.effect.url,
        body: record.effect.body,
        contentType: record.effect.contentType,
        cookie: record.effect.cookie,
      });
      if (again.digest !== record.digest) return fail('binding-mismatch');
      const nonce = randomBytes(32).toString('hex');
      applyControls(tickets, [
        {
          kind: 'arm',
          uid: EXECUTOR_UID,
          id: record.id,
          digest: record.digest,
          nonce,
        },
      ]);
      const decision = decide(tickets, { digest: record.digest, nonce, now });
      if (!decision.allow) return fail(decision.reason);
      let dispatched = false;
      let dispatchError: string | null = null;
      try {
        await input.dispatch(record.effect);
        dispatched = true;
      } catch {
        dispatchError = 'dispatch-failed';
      } finally {
        applyControls(tickets, [{ kind: 'consumed', uid: GATE_UID, id: record.id, nonce }]);
        record.status = 'executed';
      }
      if (!dispatched || dispatchError) return fail(dispatchError ?? 'dispatch-failed');
      const path = new URL(record.effect.url).pathname;
      const verified = matchEffects(
        [
          {
            kind: 'effect',
            method: record.effect.method,
            path,
            bodySha256: again.bodySha256,
            cookieSha256: again.cookieSha256,
            contentType: record.effect.contentType,
          },
        ],
        [
          {
            decision: 'forward',
            digest: record.digest,
            method: record.effect.method,
            url: record.effect.url,
            path,
            bodySha256: again.bodySha256,
            cookieSha256: again.cookieSha256,
            contentType: record.effect.contentType,
          },
        ],
        issued,
      );
      if (!verified.ok) return fail(verified.reason);
      return { ok: true };
    },

    cancel(id, reason) {
      const record = stored.get(id);
      if (!record || record.status === 'executed') return;
      record.status = 'cancelled';
      applyControls(tickets, [
        {
          kind: 'cancel',
          uid: AUTHORIZER_UID,
          id,
          reason: reason.slice(0, 200),
        },
      ]);
    },
  };
}
