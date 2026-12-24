import { describe, expect, it } from 'vitest';
import {
  containsNoRelaySecret,
  isRelayChatEnabled,
  redactRelaySecrets,
  relayMode,
  resolveRelayEndpoint,
} from '../access';
import { buildJobPayload } from '../context';
import { checkRelayGate, relayLimitsFromEnv } from '../guard';
import { routeTurn } from '../../g1/policy';
import type { RelayBotConfig } from '../bots';

// Synthetic values only. No real URL or key.
const KEY = 'synthetic-test-key-0123456789';
const URL_ = 'https://routine.example.test/webhook/synthetic';
const CB = 'synthetic-callback-secret-abcdef';
const bot: RelayBotConfig = {
  id: 'research',
  label: 'Rocket Research',
  folders: ['rental-services'],
  urlEnv: 'ROCKET_RELAY_RESEARCH_URL_TEST',
  keyEnv: 'ROCKET_RELAY_RESEARCH_KEY_TEST',
};
const env = {
  CORE_G1_RELAY: 'true',
  ROCKET_RELAY_RESEARCH_URL_TEST: URL_,
  ROCKET_RELAY_RESEARCH_KEY_TEST: KEY,
  ROCKET_RELAY_CALLBACK_SECRET: CB,
  ROCKET_RELAY_BOTS: JSON.stringify([bot]),
};

describe('relay credential access (server-only)', () => {
  it('is off unless CORE_G1_RELAY=true', () => {
    expect(resolveRelayEndpoint(bot, { ...env, CORE_G1_RELAY: undefined })).toEqual({
      ok: false,
      reason: 'relay_disabled',
    });
  });
  it('does not intercept ordinary chat while Conversation v2 is on, unless rollback is set', () => {
    expect(isRelayChatEnabled({ ...env, CORE_CONVERSATION_V2: 'true' })).toBe(false);
    expect(
      isRelayChatEnabled({ ...env, CORE_CONVERSATION_V2: 'true', CORE_G1_RELAY_CHAT: 'true' }),
    ).toBe(true);
    expect(isRelayChatEnabled(env)).toBe(true);
  });
  it('resolves test access in synthetic mode and refuses it in production mode', () => {
    expect(resolveRelayEndpoint(bot, env)).toMatchObject({ ok: true });
    expect(relayMode({})).toBe('synthetic');
    expect(resolveRelayEndpoint(bot, { ...env, CORE_G1_RELAY_MODE: 'production' })).toEqual({
      ok: false,
      reason: 'mode_mismatch',
    });
  });
  it('refuses production-named access in synthetic mode', () => {
    const prod = {
      ...bot,
      urlEnv: 'ROCKET_RELAY_RESEARCH_URL',
      keyEnv: 'ROCKET_RELAY_RESEARCH_KEY',
    };
    expect(
      resolveRelayEndpoint(prod, {
        ...env,
        ROCKET_RELAY_RESEARCH_URL: URL_,
        ROCKET_RELAY_RESEARCH_KEY: KEY,
      }),
    ).toEqual({ ok: false, reason: 'mode_mismatch' });
  });
  it('refuses client-exposed names, non-https urls and missing keys', () => {
    expect(
      resolveRelayEndpoint({ ...bot, keyEnv: 'NEXT_PUBLIC_ROCKET_RELAY_KEY_TEST' }, env),
    ).toEqual({ ok: false, reason: 'client_exposed_name' });
    expect(
      resolveRelayEndpoint(bot, {
        ...env,
        ROCKET_RELAY_RESEARCH_URL_TEST: 'http://x.example.test',
      }),
    ).toEqual({ ok: false, reason: 'not_configured' });
    expect(resolveRelayEndpoint(bot, { ...env, ROCKET_RELAY_RESEARCH_KEY_TEST: '' })).toEqual({
      ok: false,
      reason: 'not_configured',
    });
  });
  it('keeps secrets out of the job payload and redacts them from log or history text', () => {
    const { payload } = buildJobPayload({
      jobId: 'job1',
      attempt: 1,
      task: 'Synthetic comps',
      turns: [],
      callbackUrl: 'https://rocket.example.test/api/v1/core/relay-callback',
    });
    expect(containsNoRelaySecret(JSON.stringify(payload), env)).toBe(true);
    const leaked = 'submit failed for ' + URL_ + ' with ' + KEY + ' / ' + CB;
    const clean = redactRelaySecrets(leaked, env);
    expect(clean).not.toContain(KEY);
    expect(clean).not.toContain(URL_);
    expect(clean).not.toContain(CB);
  });
});

describe('relay gate', () => {
  const base = {
    ownerAuthenticated: true,
    organizationId: 'org_a',
    allowedOrganizations: 'org_a, org_b',
    decision: routeTurn('Find rental comps for a synthetic unit'),
    jobsTodayForOrganization: 0,
    jobsInFlightForOrganization: 0,
  };
  it('allows an authenticated owner in an allowed org for a normal task', () => {
    expect(checkRelayGate(base)).toEqual({ ok: true });
  });
  it('refuses no session, other orgs, restricted sources and consequential requests', () => {
    expect(checkRelayGate({ ...base, ownerAuthenticated: false })).toMatchObject({
      reason: 'not_owner',
    });
    expect(checkRelayGate({ ...base, organizationId: 'org_c' })).toMatchObject({
      reason: 'org_not_allowed',
    });
    expect(checkRelayGate({ ...base, allowedOrganizations: undefined })).toMatchObject({
      reason: 'org_not_allowed',
    });
    expect(
      checkRelayGate({ ...base, decision: routeTurn('Search Craigslist for comps') }),
    ).toMatchObject({ reason: 'restricted_source' });
    expect(checkRelayGate({ ...base, decision: routeTurn('Publish the ad now') })).toMatchObject({
      reason: 'consequential_needs_approval',
    });
  });
  it('enforces daily and in-flight caps from server config', () => {
    expect(checkRelayGate({ ...base, jobsTodayForOrganization: 40 })).toMatchObject({
      reason: 'daily_limit',
    });
    expect(checkRelayGate({ ...base, jobsInFlightForOrganization: 3 })).toMatchObject({
      reason: 'concurrency_limit',
    });
    const limits = relayLimitsFromEnv({
      CORE_G1_RELAY_DAILY_LIMIT: '10',
      CORE_G1_RELAY_INFLIGHT_LIMIT: 'x',
    });
    expect(limits).toEqual({ perDay: 10, inFlight: 3 });
    expect(checkRelayGate({ ...base, jobsTodayForOrganization: 10, limits })).toMatchObject({
      reason: 'daily_limit',
    });
  });
});

describe('relay limits defaults', () => {
  it('unset or blank limits keep 40/day and 3 in flight', () => {
    expect(relayLimitsFromEnv({})).toEqual({ perDay: 40, inFlight: 3 });
    expect(relayLimitsFromEnv({ CORE_G1_RELAY_DAILY_LIMIT: ' ' })).toEqual({
      perDay: 40,
      inFlight: 3,
    });
  });
});
