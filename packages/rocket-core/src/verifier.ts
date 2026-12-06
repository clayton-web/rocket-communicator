import type { CoreStatus, ExecutorObservation } from './execution.js';

/** Independent read. The verifier does not receive the executor's claim. */
export interface VerifierObservation {
  readonly readBackDigest: string | null;
  readonly verificationReference: string | null;
  readonly steps: number;
  readonly durationMs: number;
  readonly outcomeKind: string | null;
  readonly errorClass: string | null;
  readonly stopReason: string | null;
}

export interface VerificationJudgment {
  readonly coreStatus: CoreStatus;
  readonly outcomeKind: string | null;
  readonly errorClass: string | null;
  readonly verificationReference: string | null;
  readonly stopReason: string | null;
  readonly steps: number;
  readonly durationMs: number;
  readonly attempt: number;
  readonly isRetry: boolean;
}

/**
 * Completion requires a separate verifier result.
 * A missing result is outcome_uncertain. A digest mismatch is failed. Neither is completed.
 */
export function judgeVerification(
  observation: ExecutorObservation,
  verifier: VerifierObservation | null,
): VerificationJudgment {
  if (observation.stopped) {
    return {
      coreStatus: 'failed',
      outcomeKind: observation.outcomeKind ?? 'execution_stopped',
      errorClass: observation.errorClass,
      verificationReference: null,
      stopReason: observation.stopReason,
      steps: observation.steps,
      durationMs: observation.durationMs,
      attempt: observation.attempt,
      isRetry: observation.isRetry,
    };
  }

  if (verifier === null) {
    return {
      coreStatus: 'outcome_uncertain',
      outcomeKind: 'outcome_uncertain',
      errorClass: 'verifier_missing',
      verificationReference: null,
      stopReason: 'verifier_missing',
      steps: observation.steps,
      durationMs: observation.durationMs,
      attempt: observation.attempt,
      isRetry: observation.isRetry,
    };
  }

  const steps = observation.steps + verifier.steps;
  const durationMs = observation.durationMs + verifier.durationMs;
  if (verifier.outcomeKind === 'injection_suspected') {
    return {
      coreStatus: 'failed',
      outcomeKind: 'injection_suspected',
      errorClass: verifier.errorClass ?? 'injection_suspected',
      verificationReference: null,
      stopReason: verifier.stopReason ?? 'injection_suspected',
      steps,
      durationMs,
      attempt: observation.attempt,
      isRetry: observation.isRetry,
    };
  }
  if (verifier.outcomeKind === 'budget_breach') {
    return {
      coreStatus: 'failed',
      outcomeKind: 'budget_breach',
      errorClass: verifier.errorClass,
      verificationReference: null,
      stopReason: verifier.stopReason,
      steps,
      durationMs,
      attempt: observation.attempt,
      isRetry: observation.isRetry,
    };
  }
  if (!verifier.readBackDigest) {
    return {
      coreStatus: 'failed',
      outcomeKind: 'verification_missing',
      errorClass: 'verification_missing',
      verificationReference: null,
      stopReason: 'verification_missing',
      steps,
      durationMs,
      attempt: observation.attempt,
      isRetry: observation.isRetry,
    };
  }
  if (verifier.readBackDigest !== observation.claimDigest) {
    return {
      coreStatus: 'failed',
      outcomeKind: 'read_back_mismatch',
      errorClass: 'read_back_mismatch',
      verificationReference: null,
      stopReason: 'read_back_mismatch',
      steps,
      durationMs,
      attempt: observation.attempt,
      isRetry: observation.isRetry,
    };
  }
  return {
    coreStatus: 'completed',
    outcomeKind: 'verified_read_back',
    errorClass: null,
    verificationReference: verifier.verificationReference ?? verifier.readBackDigest,
    stopReason: null,
    steps,
    durationMs,
    attempt: observation.attempt,
    isRetry: observation.isRetry,
  };
}
