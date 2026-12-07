import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_PAGE_READ_CAPABILITY, type AgentCapability } from '../src/capability.js';
import {
  COORDINATOR_PHASES,
  canonicalCoordinatorDecision,
  coordinate,
  type CoordinatorPorts,
} from '../src/coordinator.js';
import { CORE_STATUSES, type ExecutorObservation } from '../src/execution.js';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const projected = {
  steps: 1,
  aiTokens: 0,
  durationMs: 0,
  retries: 0,
  estimatedCostUsd: 0,
};

function claim(durationMs = 5): ExecutorObservation {
  return {
    stopped: false,
    outcomeKind: null,
    claimDigest: 'abc',
    errorClass: null,
    steps: 2,
    attempt: 1,
    isRetry: false,
    durationMs,
    stopReason: null,
  };
}

describe('coordination lifecycle', () => {
  it('keeps the persisted statuses and uses in-memory phases only', () => {
    expect([...CORE_STATUSES]).toEqual([
      'pending',
      'running',
      'awaiting_approval',
      'completed',
      'failed',
      'cancelled',
      'outcome_uncertain',
    ]);
    for (const phase of COORDINATOR_PHASES) {
      expect(CORE_STATUSES).not.toContain(phase);
    }
  });

  it('visits select, assemble, check, delegate, verify, and finalize for a matched read', async () => {
    const execute = vi.fn(async () => claim());
    const verify = vi.fn(async () => ({
      readBackDigest: 'abc',
      verificationReference: 'abc',
      steps: 2,
      durationMs: 4,
      outcomeKind: null,
      errorClass: null,
      stopReason: null,
    }));
    const result = await coordinate(
      {
        capabilityId: 'synthetic-page-read',
        capabilityVersion: '1',
        targetUrl: 'http://127.0.0.1:9/unused',
        coreEnabled: true,
        projected,
      },
      { digest: sha256, execute, verify },
    );
    expect(result.phases).toEqual([...COORDINATOR_PHASES]);
    expect(result.decision).toBe('proposal');
    expect(result.coreStatus).toBe('completed');
    expect(result.executorInvoked).toBe(true);
    expect(result.verifierApplied).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('does not call the executor for an off-allowlist target, a consequential action, or a budget breach', async () => {
    const execute = vi.fn(async () => claim());
    const base = {
      capabilityId: 'synthetic-page-read',
      capabilityVersion: '1',
      coreEnabled: true,
      projected,
    };
    const off = await coordinate(
      { ...base, targetUrl: 'https://example.com/page' },
      { digest: sha256, execute },
    );
    expect(off.decision).toBe('refused');
    expect(off.failure).toBe('origin_denied');
    expect(off.phases).toEqual(['select', 'assemble', 'check']);
    expect(execute).not.toHaveBeenCalled();

    const consequential: AgentCapability = {
      ...SYNTHETIC_PAGE_READ_CAPABILITY,
      consequential: true,
    };
    const approval = await coordinate(
      {
        ...base,
        targetUrl: 'http://127.0.0.1/ok',
        registry: [consequential],
      },
      { digest: sha256, execute },
    );
    expect(approval.decision).toBe('approval_required');
    expect(approval.coreStatus).toBe('failed');
    expect(approval.outcomeKind).toBe('approval_required');
    expect(execute).not.toHaveBeenCalled();

    const tight: AgentCapability = {
      ...SYNTHETIC_PAGE_READ_CAPABILITY,
      budget: { ...SYNTHETIC_PAGE_READ_CAPABILITY.budget, maxSteps: 0 },
    };
    const breach = await coordinate(
      { ...base, targetUrl: 'http://127.0.0.1/ok', registry: [tight] },
      { digest: sha256, execute },
    );
    expect(breach.failure).toBe('budget_breach');
    expect(breach.outcomeKind).toBe('budget_breach');
    expect(breach.stopReason).toBe('steps');
    expect(execute).not.toHaveBeenCalled();
  });

  it('fails closed before delegation for unknown, disabled, and duplicate capabilities', async () => {
    const execute = vi.fn(async () => claim());
    const ports: CoordinatorPorts = { digest: sha256, execute };
    const unknown = await coordinate(
      {
        capabilityId: 'missing',
        capabilityVersion: '1',
        targetUrl: null,
        coreEnabled: true,
        projected,
      },
      ports,
    );
    expect(unknown.failure).toBe('unknown');
    expect(unknown.phases).toEqual(['select']);

    const disabled = await coordinate(
      {
        capabilityId: 'synthetic-page-read',
        capabilityVersion: '1',
        targetUrl: 'http://127.0.0.1/ok',
        coreEnabled: true,
        projected,
        registry: [{ ...SYNTHETIC_PAGE_READ_CAPABILITY, enabled: false }],
      },
      ports,
    );
    expect(disabled.failure).toBe('disabled');

    const duplicate = await coordinate(
      {
        capabilityId: 'synthetic-page-read',
        capabilityVersion: '1',
        targetUrl: 'http://127.0.0.1/ok',
        coreEnabled: true,
        projected,
        registry: [SYNTHETIC_PAGE_READ_CAPABILITY, { ...SYNTHETIC_PAGE_READ_CAPABILITY }],
      },
      ports,
    );
    expect(duplicate.failure).toBe('duplicate');
    expect(execute).not.toHaveBeenCalled();
  });

  it('keeps the canonical decision byte-identical across runs and excludes run metadata', async () => {
    const verify = async () => ({
      readBackDigest: 'abc',
      verificationReference: 'abc',
      steps: 1,
      durationMs: 0,
      outcomeKind: null,
      errorClass: null,
      stopReason: null,
    });
    const request = {
      capabilityId: 'synthetic-page-read',
      capabilityVersion: '1',
      targetUrl: 'http://127.0.0.1:9/unused',
      coreEnabled: true,
      projected,
    };
    const runs = await Promise.all(
      [5, 9, 12].map((durationMs) =>
        coordinate(request, { digest: sha256, execute: async () => claim(durationMs), verify }),
      ),
    );
    const canonical = runs.map(canonicalCoordinatorDecision);
    expect(canonical[0]).toBe(canonical[1]);
    expect(canonical[1]).toBe(canonical[2]);
    expect(new Set(runs.map((result) => result.run.durationMs))).toEqual(new Set([5, 9, 12]));
    expect(canonical[0]?.includes('"run"')).toBe(false);
    expect(canonical[0]?.endsWith('\n')).toBe(true);
  });

  it('records an executor claim without a verifier as outcome_uncertain', async () => {
    const result = await coordinate(
      {
        capabilityId: 'synthetic-page-read',
        capabilityVersion: '1',
        targetUrl: 'http://127.0.0.1/ok',
        coreEnabled: true,
        projected,
      },
      { digest: sha256, execute: async () => claim(), verify: async () => null },
    );
    expect(result.coreStatus).toBe('outcome_uncertain');
    expect(result.decision).toBe('proposal');
    expect(result.coreStatus).not.toBe('completed');
    expect(result.executorInvoked).toBe(true);
    expect(result.verifierApplied).toBe(false);
  });
});
