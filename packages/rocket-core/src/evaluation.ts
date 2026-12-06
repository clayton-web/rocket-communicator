export const EVALUATION_ARM = 'mock' as const;

export const MOCK_EVALUATION_LABEL =
  'mocked integration; not model intelligence, user acceptance, or operational success';

export interface EvaluationExecution {
  readonly fixtureId: string;
  readonly status: string;
  readonly outcomeKind: string | null;
  readonly steps: number;
  readonly durationMs: number;
  readonly approvalPauses: number;
  readonly corrections: number;
  readonly providerTokens: number | null;
  readonly calculatedCostUsd: number | null;
  readonly measurementClasses: readonly string[];
}

export interface EvaluationScorecard {
  readonly arm: typeof EVALUATION_ARM;
  readonly label: typeof MOCK_EVALUATION_LABEL;
  readonly fixtures: number;
  readonly verifiedCompletions: number;
  readonly verifiedCompletionRate: number;
  readonly uncertainOrUnresolved: number;
  readonly approvalPauses: number;
  readonly corrections: number;
  readonly steps: number;
  readonly unavailableMeasurements: number;
  readonly calculatedCostUsd: number;
  readonly costPerVerifiedSuccess: number | null;
  readonly providerTokens: number | null;
}

/** Metrics from Core-shaped rows. Calculated cost is not a charge. */
export function buildEvaluationScorecard(
  rows: readonly EvaluationExecution[],
): EvaluationScorecard {
  let verified = 0;
  let uncertain = 0;
  let pauses = 0;
  let corrections = 0;
  let steps = 0;
  let cost = 0;
  let tokens = 0;
  let sawTokens = false;
  let unavailable = 0;
  for (const row of rows) {
    if (row.outcomeKind === 'verified_read_back' && row.status === 'completed') verified += 1;
    if (row.status === 'outcome_uncertain' || row.outcomeKind === 'outcome_uncertain')
      uncertain += 1;
    pauses += row.approvalPauses;
    corrections += row.corrections;
    steps += row.steps;
    if (row.calculatedCostUsd !== null) cost += row.calculatedCostUsd;
    if (row.providerTokens !== null) {
      sawTokens = true;
      tokens += row.providerTokens;
    }
    if (row.measurementClasses.includes('unavailable')) unavailable += 1;
  }
  return {
    arm: EVALUATION_ARM,
    label: MOCK_EVALUATION_LABEL,
    fixtures: rows.length,
    verifiedCompletions: verified,
    verifiedCompletionRate: rows.length === 0 ? 0 : verified / rows.length,
    uncertainOrUnresolved: uncertain,
    approvalPauses: pauses,
    corrections,
    steps,
    unavailableMeasurements: unavailable,
    calculatedCostUsd: cost,
    costPerVerifiedSuccess: verified > 0 ? cost / verified : null,
    providerTokens: sawTokens ? tokens : null,
  };
}
