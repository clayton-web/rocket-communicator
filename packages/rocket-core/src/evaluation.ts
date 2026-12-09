export const EVALUATION_ARMS = ['mock', 'live', 'deterministic'] as const;
export type EvaluationArm = (typeof EVALUATION_ARMS)[number];

export const EVALUATION_ARM = 'mock' as const satisfies EvaluationArm;

export const MOCK_EVALUATION_LABEL =
  'mocked integration; not model intelligence, user acceptance, or operational success';

export const LIVE_EVALUATION_LABEL = 'live loopback synthetic fixtures; not operational readiness';

export const DETERMINISTIC_EVALUATION_LABEL = 'deterministic control; no provider call';

const ARM_LABELS: Record<EvaluationArm, string> = {
  mock: MOCK_EVALUATION_LABEL,
  live: LIVE_EVALUATION_LABEL,
  deterministic: DETERMINISTIC_EVALUATION_LABEL,
};

export interface EvaluationExecution {
  readonly fixtureId: string;
  readonly status: string;
  readonly outcomeKind: string | null;
  readonly steps: number | null;
  readonly durationMs: number | null;
  readonly approvalPauses: number | null;
  readonly corrections: number | null;
  readonly providerTokens: number | null;
  readonly calculatedCostUsd: number | null;
  readonly measurementClasses: readonly string[];
}

export interface EvaluationScorecard {
  readonly arm: EvaluationArm;
  readonly label: string;
  readonly fixtures: number;
  readonly verifiedCompletions: number;
  readonly verifiedCompletionRate: number;
  readonly uncertainOrUnresolved: number;
  readonly approvalPauses: number | null;
  readonly corrections: number | null;
  readonly steps: number | null;
  readonly unavailableMeasurements: number;
  readonly calculatedCostUsd: number | null;
  readonly costPerVerifiedSuccess: number | null;
  readonly providerTokens: number | null;
}

/** Metrics from Core-shaped rows. Calculated cost is not a charge. */
export function buildEvaluationScorecard(
  rows: readonly EvaluationExecution[],
  options?: { readonly arm?: EvaluationArm },
): EvaluationScorecard {
  const arm = options?.arm ?? EVALUATION_ARM;
  let verified = 0;
  let uncertain = 0;
  let pauses = 0;
  let pausesUnavailable = false;
  let corrections = 0;
  let correctionsUnavailable = false;
  let steps = 0;
  let stepsUnavailable = false;
  let cost = 0;
  let sawCost = false;
  let tokens = 0;
  let sawTokens = false;
  let unavailable = 0;
  for (const row of rows) {
    if (row.outcomeKind === 'verified_read_back' && row.status === 'completed') verified += 1;
    if (row.status === 'outcome_uncertain' || row.outcomeKind === 'outcome_uncertain')
      uncertain += 1;
    if (row.approvalPauses === null) pausesUnavailable = true;
    else pauses += row.approvalPauses;
    if (row.corrections === null) correctionsUnavailable = true;
    else corrections += row.corrections;
    if (row.steps === null) stepsUnavailable = true;
    else steps += row.steps;
    if (row.calculatedCostUsd !== null) {
      sawCost = true;
      cost += row.calculatedCostUsd;
    }
    if (row.providerTokens !== null) {
      sawTokens = true;
      tokens += row.providerTokens;
    }
    if (row.measurementClasses.includes('unavailable')) unavailable += 1;
  }
  return {
    arm,
    label: ARM_LABELS[arm],
    fixtures: rows.length,
    verifiedCompletions: verified,
    verifiedCompletionRate: rows.length === 0 ? 0 : verified / rows.length,
    uncertainOrUnresolved: uncertain,
    approvalPauses: pausesUnavailable ? null : pauses,
    corrections: correctionsUnavailable ? null : corrections,
    steps: stepsUnavailable ? null : steps,
    unavailableMeasurements: unavailable,
    calculatedCostUsd: sawCost ? cost : null,
    costPerVerifiedSuccess: sawCost && verified > 0 ? cost / verified : null,
    providerTokens: sawTokens ? tokens : null,
  };
}
