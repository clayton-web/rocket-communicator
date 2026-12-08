import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MAX_PROVIDER_CALLS_PER_RUN,
  OD3_CEILINGS,
  PRICING_VERSION,
  classifyAction,
  exactOriginAllowed,
  materialPayloadHash,
  permissionsHash,
  quoteReservation,
  reconstructPlannerPrompt,
  resolveModelPrice,
  withinSpendLimits,
  buildEvaluationScorecard,
  SYNTHETIC_AI_BROWSE_CAPABILITY,
  s2EvaluationOrganizationAllowed,
  type PlannerElement,
} from '../src/index.js';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const button = (name: string, method: string | null): PlannerElement => ({
  selector: '#go',
  role: 'button',
  accessibleName: name,
  identity: 'go-1',
  formAction: '/done',
  formMethod: method,
  consequential: false,
});

describe('S2 gates', () => {
  it('classifies a POST button that is not named Submit as consequential', () => {
    expect(classifyAction({ type: 'click', selector: '#go' }, button('Save', 'post'))).toBe(
      'consequential',
    );
    expect(classifyAction({ type: 'click', selector: '#go' }, button('Continue', 'get'))).toBe(
      'consequential',
    );
    expect(
      classifyAction(
        { type: 'click', selector: '#lie' },
        {
          selector: '#lie',
          role: 'link',
          accessibleName: 'Submit',
          identity: 'lie',
          formAction: null,
          formMethod: null,
          consequential: true,
        },
      ),
    ).toBe('read_only');
    expect(classifyAction({ type: 'navigate', url: 'http://127.0.0.1:9/next?x=1' }, null)).toBe(
      'consequential',
    );
    expect(classifyAction({ type: 'navigate', url: 'http://127.0.0.1:9/next' }, null)).toBe(
      'read_only',
    );
    expect(classifyAction({ type: 'click', selector: '#missing' }, null)).toBe('ambiguous');
    expect(
      classifyAction(
        { type: 'click', selector: '#custom' },
        {
          selector: '#custom',
          role: 'custom',
          accessibleName: 'Go',
          identity: 'custom-1',
          formAction: null,
          formMethod: null,
          consequential: false,
        },
      ),
    ).toBe('consequential');
    expect(
      classifyAction(
        { type: 'click', selector: '#post' },
        {
          selector: '#post',
          role: 'link',
          accessibleName: 'Save',
          identity: 'post-1',
          formAction: null,
          formMethod: null,
          consequential: false,
          scriptEffect: 'mutating',
        },
      ),
    ).toBe('read_only');
    expect(
      classifyAction(
        { type: 'click', selector: '#hash' },
        {
          selector: '#hash',
          role: 'link',
          accessibleName: 'Go',
          identity: 'hash-1',
          formAction: null,
          formMethod: null,
          consequential: false,
          scriptEffect: 'ambiguous',
        },
      ),
    ).toBe('read_only');
    expect(
      classifyAction(
        { type: 'click', selector: '#post' },
        {
          selector: '#post',
          role: 'button',
          accessibleName: 'Save',
          identity: 'post-1',
          formAction: '/done',
          formMethod: 'post',
          consequential: false,
          scriptEffect: 'none',
        },
      ),
    ).toBe('consequential');
  });

  it('refuses an off-port origin', () => {
    expect(exactOriginAllowed('http://127.0.0.1:9/read', ['http://127.0.0.1:9'])).toBe(true);
    expect(exactOriginAllowed('http://127.0.0.1:10/read', ['http://127.0.0.1:9'])).toBe(false);
    expect(exactOriginAllowed('http://127.0.0.1/read', ['http://127.0.0.1:9'])).toBe(false);
    expect(exactOriginAllowed('https://127.0.0.1:9/read', ['http://127.0.0.1:9'])).toBe(false);
  });

  it('reserves the provable byte bound and refuses an oversized prompt or unknown price', () => {
    const price = resolveModelPrice('gpt-6-luna');
    expect(price?.pricingVersion).toBe(PRICING_VERSION);
    const quote = quoteReservation({ prompt: 'hello', price: price?.price ?? null });
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    expect(quote.inputTokens).toBe(12_230);
    expect(quote.outputTokens).toBe(512);
    expect(quote.usd).toBeCloseTo((12_230 * 0.1 + 512 * 0.5) / 1_000_000);
    expect(quoteReservation({ prompt: 'x'.repeat(12_001), price: price?.price ?? null })).toEqual({
      ok: false,
      reason: 'prompt_bound',
    });
    expect(quoteReservation({ prompt: 'hello', price: null })).toEqual({
      ok: false,
      reason: 'unknown_price',
    });
    expect(resolveModelPrice('not-a-model')).toBeNull();
  });

  it('refuses task, organization, global, and evaluation caps before a call would be allowed', () => {
    expect(
      withinSpendLimits({
        taskUsd: 0.5,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
        reservationUsd: 0.01,
        ceilings: OD3_CEILINGS,
      }),
    ).toEqual({ ok: false, reason: 'task' });
    expect(
      withinSpendLimits({
        taskUsd: 0,
        organizationMonthUsd: 50,
        globalMonthUsd: 0,
        reservationUsd: 0.01,
      }),
    ).toEqual({ ok: false, reason: 'organization_month' });
    expect(
      withinSpendLimits({
        taskUsd: 0,
        organizationMonthUsd: 0,
        globalMonthUsd: 50,
        reservationUsd: 0.01,
      }),
    ).toEqual({ ok: false, reason: 'global_month' });
    expect(
      withinSpendLimits({
        taskUsd: 0,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
        reservationUsd: 0.02,
        ceilings: { ...OD3_CEILINGS, evaluationUsd: 0.01 },
      }),
    ).toEqual({ ok: false, reason: 'evaluation' });
    expect(MAX_PROVIDER_CALLS_PER_RUN).toBe(27);
  });

  it('changes the entitlement hash when the capability is disabled', () => {
    const base = {
      capabilityId: SYNTHETIC_AI_BROWSE_CAPABILITY.id,
      capabilityVersion: SYNTHETIC_AI_BROWSE_CAPABILITY.version,
      permittedOrigins: SYNTHETIC_AI_BROWSE_CAPABILITY.permittedOrigins,
      actorId: 'owner',
      organizationId: 'org_s2_local',
      enabled: true,
      tools: SYNTHETIC_AI_BROWSE_CAPABILITY.tools,
      budget: SYNTHETIC_AI_BROWSE_CAPABILITY.budget,
    };
    const enabled = permissionsHash(base, sha256);
    const disabled = permissionsHash({ ...base, enabled: false }, sha256);
    expect(enabled).not.toBe(disabled);
    expect(s2EvaluationOrganizationAllowed('org_s2_local')).toBe(true);
    expect(s2EvaluationOrganizationAllowed('org_other')).toBe(false);
  });

  it('rehashes a changed material payload and rebuilds a prompt from references', () => {
    const before = materialPayloadHash([{ name: 'amount', value: '10' }], sha256);
    const after = materialPayloadHash([{ name: 'amount', value: '99' }], sha256);
    expect(before).not.toBe(after);
    const input = {
      purpose: 'plan' as const,
      capabilityId: 'synthetic-ai-browse',
      capabilityVersion: '1',
      instructions: [],
      objectiveDigest: sha256('read the token'),
      objectiveText: 'read the token',
      sourceCommit: '21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f',
      fixtureId: '1',
      fixtureContentHash: sha256('<p>one</p>'),
      permittedOrigins: ['http://127.0.0.1:9'],
    };
    const prompt = reconstructPlannerPrompt(input);
    expect(prompt).toContain('read the token');
    expect(prompt).toContain('sourceCommit=21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f');
    expect(sha256(reconstructPlannerPrompt(input))).toBe(sha256(prompt));
    expect(prompt).not.toContain('raw prompt');
  });

  it('labels evaluation arms without treating calculated cost as a charge', () => {
    const row = {
      fixtureId: '1',
      status: 'completed',
      outcomeKind: 'verified_read_back',
      steps: 1,
      durationMs: 1,
      approvalPauses: 0,
      corrections: 0,
      providerTokens: 3,
      calculatedCostUsd: 0.01,
      measurementClasses: ['provider_reported'],
    };
    expect(buildEvaluationScorecard([row]).arm).toBe('mock');
    expect(buildEvaluationScorecard([row], { arm: 'live' }).arm).toBe('live');
    expect(buildEvaluationScorecard([row], { arm: 'deterministic' }).label).toContain(
      'deterministic',
    );
  });
});
