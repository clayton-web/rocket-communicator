import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { approvalPayload, normalizeLowS, type ApprovalClaims } from '@aicaa/s2-action';
import { SPEND_LIMITS_OFF, type SpendLimitConfig } from '@aicaa/rocket-core';
import {
  createOperator,
  type ComputerAction,
  type ComputerBrowser,
  type ComputerProvider,
  type HttpEffect,
  type Operator,
  type PreparedAction,
} from '../src/index.js';

export const BODY = 'field=approved-body';

export const EFFECT: HttpEffect = {
  method: 'POST',
  url: 'https://fixture.test/submit',
  body: Buffer.from(BODY),
  contentType: 'application/x-www-form-urlencoded',
  cookie: 'sid=fixture',
};

export interface ScriptedBrowser {
  readonly browser: ComputerBrowser;
  readonly performed: ComputerAction[];
  readonly dispatched: string[];
  readonly previews: ComputerAction[];
}

export function scriptedBrowser(
  previewFor: (action: ComputerAction) => 'read_only' | 'consequential' | 'ambiguous' = (
    action,
  ) => {
    if (action.kind === 'click' && action.target.kind === 'point' && action.target.x === 20) {
      return 'consequential';
    }
    if (
      action.kind === 'click' &&
      action.target.kind === 'ref' &&
      action.target.ref === 'ref_submit'
    ) {
      return 'consequential';
    }
    if (action.kind === 'type' && action.submit) return 'consequential';
    if (action.kind === 'key' && action.keys.some((key) => /^(enter|return)$/i.test(key))) {
      return 'consequential';
    }
    if (action.kind === 'navigate' && action.url.includes('/submit')) return 'consequential';
    return 'read_only';
  },
): ScriptedBrowser {
  const performed: ComputerAction[] = [];
  const dispatched: string[] = [];
  const previews: ComputerAction[] = [];
  const browser: ComputerBrowser = {
    async preview(action) {
      previews.push(action);
      const klass = previewFor(action);
      if (klass === 'consequential') return { class: 'consequential', effect: EFFECT };
      if (klass === 'ambiguous') return { class: 'ambiguous' };
      return { class: 'read_only' };
    },
    async performReadOnly(action) {
      performed.push(action);
    },
    async dispatch(effect) {
      dispatched.push(effect.body.toString('utf8'));
    },
  };
  return { browser, performed, dispatched, previews };
}

export function ownerKeys(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export function signPrepared(
  privateKeyPem: string,
  prepared: PreparedAction,
  nonce = 'owner-nonce-1',
): { payload: string; signature: Buffer } {
  const claims: ApprovalClaims = {
    id: prepared.id,
    digest: prepared.digest,
    expiresAt: prepared.expiresAt,
    cost: prepared.cost,
    approvalNonce: nonce,
  };
  const payload = approvalPayload(claims);
  return {
    payload,
    signature: normalizeLowS(sign(null, Buffer.from(payload), createPrivateKey(privateKeyPem))),
  };
}

export interface Running {
  readonly operator: Operator;
  readonly keys: { publicKeyPem: string; privateKeyPem: string };
  readonly browser: ScriptedBrowser;
  advance(ms: number): void;
}

export function startSession(
  provider: ComputerProvider,
  browser: ScriptedBrowser = scriptedBrowser(),
  spend: { taskUsd: number; organizationMonthUsd: number; globalMonthUsd: number } = {
    taskUsd: 0,
    organizationMonthUsd: 0,
    globalMonthUsd: 0,
  },
  limits?: SpendLimitConfig,
): Running {
  if (limits === undefined) {
    throw new Error('pass SPEND_LIMITS_OFF explicitly');
  }
  const keys = ownerKeys();
  let now = 1_700_000_000_000;
  const operator = createOperator({
    provider,
    browser: browser.browser,
    now: () => now,
    price: { inputUsdPerToken: 0, outputUsdPerToken: 0 },
    unsafeInProcessTestGate: true,
  });
  const started = operator.start({
    task: 'Read the fixture page',
    permittedOrigins: ['https://fixture.test'],
    attribution: {
      requestId: 'req_1',
      capabilityId: 'synthetic-ai-browse',
      capabilityVersion: '1',
      organizationId: 'org_1',
      actorId: 'owner-1',
    },
    spend,
    limits,
    publicKeyPem: keys.publicKeyPem,
  });
  if (!started.ok) throw new Error(started.reason);
  return {
    operator,
    keys,
    browser,
    advance: (ms) => {
      now += ms;
    },
  };
}

export function zeroUsage(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { input_tokens: 0, output_tokens: 0, ...extra };
}
