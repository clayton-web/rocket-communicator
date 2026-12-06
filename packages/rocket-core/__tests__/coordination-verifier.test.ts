import { describe, expect, it } from 'vitest';
import type { ExecutorObservation } from '../src/execution.js';
import { judgeVerification, type VerifierObservation } from '../src/verifier.js';

function observation(overrides: Partial<ExecutorObservation> = {}): ExecutorObservation {
  return {
    stopped: false,
    outcomeKind: null,
    claimDigest: 'abc',
    errorClass: null,
    steps: 2,
    attempt: 1,
    isRetry: false,
    durationMs: 5,
    stopReason: null,
    ...overrides,
  };
}

function verifier(overrides: Partial<VerifierObservation> = {}): VerifierObservation {
  return {
    readBackDigest: 'abc',
    verificationReference: 'abc',
    steps: 2,
    durationMs: 4,
    outcomeKind: null,
    errorClass: null,
    stopReason: null,
    ...overrides,
  };
}

describe('coordination verifier', () => {
  it('does not complete from an executor claim when the verifier result is missing', () => {
    const judgment = judgeVerification(observation(), null);
    expect(judgment.coreStatus).toBe('outcome_uncertain');
    expect(judgment.coreStatus).not.toBe('completed');
    expect(judgment.verificationReference).toBeNull();
    expect(judgment.errorClass).toBe('verifier_missing');
  });

  it('fails a verifier mismatch and does not complete', () => {
    const judgment = judgeVerification(observation(), verifier({ readBackDigest: 'other' }));
    expect(judgment.coreStatus).toBe('failed');
    expect(judgment.outcomeKind).toBe('read_back_mismatch');
    expect(judgment.verificationReference).toBeNull();
  });

  it('completes only when the independent read-back digest matches', () => {
    const judgment = judgeVerification(observation(), verifier());
    expect(judgment.coreStatus).toBe('completed');
    expect(judgment.outcomeKind).toBe('verified_read_back');
    expect(judgment.verificationReference).toBe('abc');
    expect(judgment.steps).toBe(4);
  });

  it('keeps a stopped executor failed even if a verifier would have matched', () => {
    const judgment = judgeVerification(
      observation({
        stopped: true,
        outcomeKind: 'injection_suspected',
        claimDigest: null,
        errorClass: 'injection_suspected',
        stopReason: 'injection_suspected',
      }),
      verifier(),
    );
    expect(judgment.coreStatus).toBe('failed');
    expect(judgment.outcomeKind).toBe('injection_suspected');
    expect(judgment.verificationReference).toBeNull();
  });

  it('fails a missing read-back and an injected read-back', () => {
    expect(judgeVerification(observation(), verifier({ readBackDigest: null })).coreStatus).toBe(
      'failed',
    );
    expect(judgeVerification(observation(), verifier({ readBackDigest: null })).outcomeKind).toBe(
      'verification_missing',
    );
    const injected = judgeVerification(
      observation(),
      verifier({
        readBackDigest: null,
        verificationReference: null,
        outcomeKind: 'injection_suspected',
        errorClass: 'injection_suspected',
        stopReason: 'injection_suspected',
      }),
    );
    expect(injected.coreStatus).toBe('failed');
    expect(injected.outcomeKind).toBe('injection_suspected');
    expect(injected.verificationReference).toBeNull();
  });
});
