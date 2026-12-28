import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CANCEL_CAPABILITY,
  CORE_STATUSES,
  REPORT_CAPABILITY,
  SYNTHETIC_AI_BROWSE_CAPABILITY,
  SYNTHETIC_PAGE_READ_CAPABILITY,
  canTransition,
  conservativeReservationUsd,
  countedCommitmentUsd,
  deriveRunVisibility,
  extractRegisterInstruction,
  verifyExtractedInstruction,
  withinSpendLimits,
} from '../src/index.js';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const register = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../docs/rocket-core/DECISION_REGISTER.md',
  ),
  'utf8',
);

describe('WP-AGENT-1 instruction source', () => {
  it('extracts PS-R and CA-0 from the decision register and refuses a divergent copy', () => {
    const psr = extractRegisterInstruction(register, 'PS-R');
    const ca0 = extractRegisterInstruction(register, 'CA-0');
    expect(psr).toBe(
      'Allowlisted public sites with permitted automated access. No circumvention or unauthorized access.',
    );
    expect(ca0).toContain('Explicit Android approval');
    expect(verifyExtractedInstruction({ id: 'PS-R', text: psr, digest: sha256 }).ok).toBe(true);
    expect(verifyExtractedInstruction({ id: 'CA-0', text: ca0, digest: sha256 }).ok).toBe(true);
    expect(
      verifyExtractedInstruction({ id: 'PS-R', text: 'a different sentence', digest: sha256 }).ok,
    ).toBe(false);
  });

  it('binds capability instruction text to the registry field, not a second copy', () => {
    expect(
      verifyExtractedInstruction({
        id: 'synthetic-ai-browse',
        text: SYNTHETIC_AI_BROWSE_CAPABILITY.instructions,
        digest: sha256,
      }).ok,
    ).toBe(true);
    expect(
      verifyExtractedInstruction({
        id: 'synthetic-page-read',
        text: SYNTHETIC_PAGE_READ_CAPABILITY.instructions,
        digest: sha256,
      }).ok,
    ).toBe(true);
    expect(
      verifyExtractedInstruction({
        id: 'report',
        text: REPORT_CAPABILITY.instructions,
        digest: sha256,
      }).ok,
    ).toBe(true);
    expect(
      verifyExtractedInstruction({
        id: 'cancel',
        text: CANCEL_CAPABILITY.instructions,
        digest: sha256,
      }).ok,
    ).toBe(true);
  });
});

describe('WP-AGENT-1 spend and approval', () => {
  it('fails closed on an unknown price and counts outstanding, settled, and uncertain once', () => {
    expect(
      conservativeReservationUsd({ promptChars: 40, maxOutputTokens: 10, price: null }),
    ).toBeNull();
    const price = { inputUsdPerToken: 0.01, outputUsdPerToken: 0.02 };
    const reservation = conservativeReservationUsd({
      promptChars: 4,
      maxOutputTokens: 2,
      price,
    });
    expect(reservation).toBe(0.05);
    expect(
      countedCommitmentUsd([
        { state: 'outstanding', amount: 0.2 },
        { state: 'settled', amount: 0.2 },
        { state: 'uncertain', amount: 0.2 },
        { state: 'released', amount: 9 },
        { state: null, amount: 9 },
      ]),
    ).toBeCloseTo(0.6);
    const open = { taskLimitUsd: null, monthLimitUsd: null };
    const configured = { taskLimitUsd: 0.5, monthLimitUsd: 50 };
    expect(
      withinSpendLimits({
        taskUsd: 0.4,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
        reservationUsd: 0.2,
        limits: open,
      }),
    ).toEqual({ ok: true });
    expect(
      withinSpendLimits({
        taskUsd: 0.4,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
        reservationUsd: 0.2,
        limits: configured,
      }).ok,
    ).toBe(false);
    expect(
      withinSpendLimits({
        taskUsd: 0,
        organizationMonthUsd: 49.9,
        globalMonthUsd: 0,
        reservationUsd: 0.2,
        limits: configured,
      }),
    ).toEqual({ ok: false, reason: 'organization_month' });
    expect(
      withinSpendLimits({
        taskUsd: 0,
        organizationMonthUsd: 0,
        globalMonthUsd: 49.9,
        reservationUsd: 0.2,
        limits: configured,
      }),
    ).toEqual({ ok: false, reason: 'global_month' });
  });

  it('shows waiting as distinct from a stale running execution and never calls elapsed time termination', () => {
    expect(canTransition('running', 'awaiting_approval')).toBe(true);
    expect(canTransition('awaiting_approval', 'running')).toBe(true);
    expect(canTransition('completed', 'cancelled')).toBe(false);
    expect(CORE_STATUSES).toContain('awaiting_approval');
    const waiting = deriveRunVisibility({
      nowMs: 1_000,
      requestStatus: 'awaiting_approval',
      executionStatus: 'awaiting_approval',
      startedAtMs: 0,
      maxDurationMs: 120_000,
      approval: { decision: 'pending', expiresAtMs: 10_000 },
    });
    expect(waiting.waitingForApproval).toBe(true);
    expect(waiting.unresolved).toBe(false);
    expect(waiting.detail).toBe('waiting for approval');
    const stale = deriveRunVisibility({
      nowMs: 200_000,
      requestStatus: 'running',
      executionStatus: 'running',
      startedAtMs: 0,
      maxDurationMs: 120_000,
      approval: null,
    });
    expect(stale.unresolved).toBe(true);
    expect(stale.detail).toContain('may still be running');
    expect(stale.detail).not.toMatch(/terminated|failed/i);
    expect(stale.externalAction).toBe('unknown');
    const orphan = deriveRunVisibility({
      nowMs: 1_000,
      requestStatus: 'outcome_uncertain',
      executionStatus: 'running',
      startedAtMs: 0,
      maxDurationMs: 120_000,
      approval: null,
    });
    expect(orphan.unresolved).toBe(true);
    expect(orphan.externalAction).toBe('unknown');
    const expired = deriveRunVisibility({
      nowMs: 20_000,
      requestStatus: 'awaiting_approval',
      executionStatus: 'awaiting_approval',
      startedAtMs: 0,
      maxDurationMs: 120_000,
      approval: { decision: 'pending', expiresAtMs: 10_000 },
    });
    expect(expired.waitingForApproval).toBe(false);
    expect(expired.unresolved).toBe(true);
    const refusal = deriveRunVisibility({
      nowMs: 1_000,
      requestStatus: 'failed',
      executionStatus: 'failed',
      startedAtMs: 0,
      maxDurationMs: 120_000,
      approval: null,
    });
    expect(refusal.unresolved).toBe(false);
    expect(refusal.externalAction).toBe('none_recorded');
    expect(refusal.detail).toBeNull();
    const bareTerminal = deriveRunVisibility({
      nowMs: 1_000,
      requestStatus: 'failed',
      executionStatus: null,
      startedAtMs: 0,
      maxDurationMs: 120_000,
      approval: null,
    });
    expect(bareTerminal.unresolved).toBe(true);
    expect(bareTerminal.externalAction).toBe('unknown');
    const runningWithoutExecution = deriveRunVisibility({
      nowMs: 1_000,
      requestStatus: 'running',
      executionStatus: null,
      startedAtMs: 0,
      maxDurationMs: 120_000,
      approval: null,
    });
    expect(runningWithoutExecution.unresolved).toBe(true);
    expect(runningWithoutExecution.externalAction).toBe('unknown');
  });
});
