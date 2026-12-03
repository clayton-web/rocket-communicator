import { describe, expect, it } from 'vitest';
import {
  acceptSuppliedExecutionOutcome,
  bindApprovalSnapshot,
  evaluateApprovalPolicy,
  isExpired,
  outcomeKindCheck,
  OUTCOME_KINDS,
  parseUtcInstant,
  preparePropertyLinkedTask,
  proposalDiffersFromSnapshot,
  type ApprovalPolicyInput,
  type TaskCaptureProposal,
} from '../src/index.js';

const NOW = '2026-06-15T16:00:00.000Z';
const BEFORE_EXPIRY = '2026-06-15T16:59:59.999Z';
const AT_EXPIRY = '2026-06-15T17:00:00.000Z';
const AFTER_EXPIRY = '2026-06-15T17:00:00.001Z';

function preparedProposal(): TaskCaptureProposal {
  const outcome = preparePropertyLinkedTask({
    now: NOW,
    policy: { proposalValidityMs: 3_600_000 },
    interpretation: {
      capability: 'property-linked-task-capture',
      propertyReference: 'property_1',
      taskDescription: 'Inspect the roof',
      followUpAt: '2026-06-20T15:00:00.000Z',
    },
    authorizedProperties: [{ propertyId: 'property_1', label: 'Harbor House' }],
    proposalId: 'proposal_1',
    actorId: 'actor_1',
    organizationId: 'org_1',
    version: 2,
    integrityEvidence: { value: 'evidence_1' },
  });
  if (outcome.kind !== 'proposal-prepared') {
    throw new Error(`expected a prepared proposal, received ${outcome.kind}`);
  }
  return outcome.proposal;
}

function confirmation(
  proposal: TaskCaptureProposal,
  overrides: Partial<ApprovalPolicyInput> = {},
): ApprovalPolicyInput {
  return {
    now: BEFORE_EXPIRY,
    actorId: proposal.actorId,
    organizationId: proposal.organizationId,
    proposalId: proposal.proposalId,
    version: proposal.version,
    capability: proposal.capability,
    actionType: proposal.actionType,
    propertyId: proposal.propertyId,
    taskDescription: proposal.payload.taskDescription,
    followUpAt: proposal.payload.followUpAt?.canonical ?? null,
    integrityEvidence: { value: proposal.integrityEvidence.value },
    pending: true,
    proposal,
    ...overrides,
  };
}

describe('validated UTC instants', () => {
  it('compares instants by epoch, including forms whose text order disagrees', () => {
    const earlierText = '2026-06-15T00:00:00Z';
    const laterText = '2026-06-15T00:00:00.001Z';
    expect(earlierText > laterText).toBe(true);

    const earlier = parseUtcInstant(earlierText);
    const later = parseUtcInstant(laterText);
    const sameAsEarlier = parseUtcInstant('2026-06-15T00:00:00.000Z');
    expect(earlier.ok && later.ok && sameAsEarlier.ok).toBe(true);
    if (!earlier.ok || !later.ok || !sameAsEarlier.ok) return;

    expect(earlier.instant.epochMilliseconds).toBe(sameAsEarlier.instant.epochMilliseconds);
    expect(isExpired(earlier.instant, later.instant)).toBe(false);
    expect(isExpired(later.instant, earlier.instant)).toBe(true);
    expect(isExpired(earlier.instant, sameAsEarlier.instant)).toBe(true);
  });

  it('rejects calendar dates and strings that only resemble an instant', () => {
    const rejected = [
      '2026-02-31T00:00:00.000Z',
      '2026-04-31T00:00:00.000Z',
      '2025-02-29T00:00:00.000Z',
      '1900-02-29T00:00:00.000Z',
      '2026-13-01T00:00:00.000Z',
      '2026-06-15T24:00:00.000Z',
      '2026-06-15T12:60:00.000Z',
      '2026-06-15T12:00:00',
      '2026-06-15T12:00:00-07:00',
      '2026-06-15T12:00:00+00:00',
      '2026-06-15',
      'not-a-time',
    ];
    for (const value of rejected) {
      expect(parseUtcInstant(value)).toEqual({ ok: false, reason: 'invalid-utc-instant' });
    }
    expect(parseUtcInstant('2024-02-29T00:00:00.000Z').ok).toBe(true);
    expect(parseUtcInstant('2000-02-29T00:00:00.000Z').ok).toBe(true);
  });
});

describe('pure policy: approval policy eligibility', () => {
  it('returns eligible-for-execution when every binding field matches before expiry', () => {
    const proposal = preparedProposal();
    const first = evaluateApprovalPolicy(confirmation(proposal));
    const second = evaluateApprovalPolicy(confirmation(proposal));
    expect(second).toEqual(first);
    expect(first.kind).toBe('eligible-for-execution');
    if (first.kind !== 'eligible-for-execution') return;
    expect(first.proposal.proposalId).toBe(proposal.proposalId);
    expect(first.proposal).not.toBe(proposal);
    expect(first.proposal.payload).not.toBe(proposal.payload);
    const sameFollowUp = evaluateApprovalPolicy(
      confirmation(proposal, { followUpAt: '2026-06-20T15:00:00Z' }),
    );
    expect(sameFollowUp.kind).toBe('eligible-for-execution');
  });

  it('rejects each binding mismatch', () => {
    const proposal = preparedProposal();
    const cases: Array<[Partial<ApprovalPolicyInput>, string]> = [
      [{ actorId: 'actor_2' }, 'actor-mismatch'],
      [{ organizationId: 'org_2' }, 'organization-mismatch'],
      [{ proposalId: 'proposal_2' }, 'proposal-id-mismatch'],
      [{ version: 3 }, 'version-mismatch'],
      [{ capability: 'property-linked-task-capture-other' }, 'capability-mismatch'],
      [{ actionType: 'other-action' }, 'action-type-mismatch'],
      [{ propertyId: 'property_2' }, 'property-mismatch'],
      [{ integrityEvidence: { value: 'evidence_2' } }, 'integrity-evidence-mismatch'],
    ];
    for (const [overrides, reason] of cases) {
      const outcome = evaluateApprovalPolicy(confirmation(proposal, overrides));
      expect(outcome.kind).toBe('policy-rejection');
      if (outcome.kind !== 'policy-rejection') continue;
      expect(outcome.reasons).toContain(reason);
    }
  });

  it('treats equal integrity evidence as the same value and a different value as a mismatch', () => {
    const proposal = preparedProposal();
    const matched = evaluateApprovalPolicy(
      confirmation(proposal, { integrityEvidence: { value: 'evidence_1' } }),
    );
    expect(matched.kind).toBe('eligible-for-execution');
    const mismatched = evaluateApprovalPolicy(
      confirmation(proposal, { integrityEvidence: { value: 'evidence_1 ' } }),
    );
    expect(mismatched).toEqual({
      kind: 'policy-rejection',
      reasons: ['integrity-evidence-mismatch'],
    });
  });

  it('rejects a top-level material change and a nested payload change', () => {
    const proposal = preparedProposal();
    const topLevel = evaluateApprovalPolicy(
      confirmation(proposal, { version: proposal.version + 1 }),
    );
    expect(topLevel).toEqual({ kind: 'policy-rejection', reasons: ['version-mismatch'] });

    const nestedText = evaluateApprovalPolicy(
      confirmation(proposal, { taskDescription: 'Inspect the gutter' }),
    );
    expect(nestedText).toEqual({ kind: 'policy-rejection', reasons: ['payload-mismatch'] });

    const nestedFollowUp = evaluateApprovalPolicy(
      confirmation(proposal, { followUpAt: '2026-06-21T15:00:00.000Z' }),
    );
    expect(nestedFollowUp).toEqual({ kind: 'policy-rejection', reasons: ['payload-mismatch'] });
  });

  it('keeps an independent snapshot when the proposal or its nested payload is mutated', () => {
    const proposal = preparedProposal();
    const snapshot = bindApprovalSnapshot(proposal);
    const originalDescription = proposal.payload.taskDescription;
    const originalPropertyId = proposal.propertyId;
    const originalFollowUp = proposal.payload.followUpAt?.epochMilliseconds;

    (proposal as { propertyId: string }).propertyId = 'property_9';
    (proposal.payload as { taskDescription: string }).taskDescription = 'changed';
    const followUp = proposal.payload.followUpAt as { epochMilliseconds: number };
    followUp.epochMilliseconds = (originalFollowUp ?? 0) + 5;

    expect(snapshot.propertyId).toBe(originalPropertyId);
    expect(snapshot.payload.taskDescription).toBe(originalDescription);
    expect(snapshot.payload.followUpAt?.epochMilliseconds).toBe(originalFollowUp);
    expect(proposalDiffersFromSnapshot(snapshot, proposal)).toBe(true);
    expect(proposalDiffersFromSnapshot(snapshot, snapshot)).toBe(false);
  });

  it('rejects a payload mismatch when the evaluated proposal text differs from the binding', () => {
    const proposal = preparedProposal();
    const snapshot = bindApprovalSnapshot(proposal);
    const request = confirmation(proposal);
    (proposal.payload as { taskDescription: string }).taskDescription =
      'changed after the snapshot';
    expect(snapshot.payload.taskDescription).toBe('Inspect the roof');
    expect(proposalDiffersFromSnapshot(snapshot, proposal)).toBe(true);
    const evaluated = evaluateApprovalPolicy(request);
    expect(evaluated.kind).toBe('policy-rejection');
    if (evaluated.kind !== 'policy-rejection') return;
    expect(evaluated.reasons).toContain('payload-mismatch');
  });

  it('rejects runtime-mutation and does not return an eligible outcome', () => {
    const proposal = preparedProposal();
    const request = confirmation(proposal);
    let payloadReads = 0;
    const shifting = {
      ...proposal,
      get payload() {
        payloadReads += 1;
        if (payloadReads <= 2) return proposal.payload;
        return { ...proposal.payload, taskDescription: 'changed during evaluation' };
      },
    } as TaskCaptureProposal;
    const evaluated = evaluateApprovalPolicy({ ...request, proposal: shifting });
    expect(evaluated.kind).not.toBe('eligible-for-execution');
    expect(evaluated.kind).toBe('policy-rejection');
    if (evaluated.kind !== 'policy-rejection') return;
    expect(evaluated.reasons).toContain('runtime-mutation');
  });

  it('returns a typed rejection for a structurally malformed proposal', () => {
    const proposal = preparedProposal();
    const request = confirmation(proposal);
    const cases: unknown[] = [
      null,
      { ...proposal, payload: null },
      { ...proposal, integrityEvidence: undefined },
      { ...proposal, propertyId: undefined },
      { ...proposal, payload: { taskDescription: 'Inspect the roof', followUpAt: 12 } },
    ];
    for (const malformed of cases) {
      const evaluation = () =>
        evaluateApprovalPolicy({ ...request, proposal: malformed as TaskCaptureProposal });
      expect(evaluation).not.toThrow();
      expect(evaluation()).toEqual({ kind: 'policy-rejection', reasons: ['invalid-input'] });
    }
  });

  it('rejects expiry at the supplied now and after it, and accepts a time before it', () => {
    const proposal = preparedProposal();
    expect(evaluateApprovalPolicy(confirmation(proposal, { now: BEFORE_EXPIRY })).kind).toBe(
      'eligible-for-execution',
    );
    expect(evaluateApprovalPolicy(confirmation(proposal, { now: AT_EXPIRY }))).toEqual({
      kind: 'policy-rejection',
      reasons: ['expired'],
    });
    expect(evaluateApprovalPolicy(confirmation(proposal, { now: AFTER_EXPIRY }))).toEqual({
      kind: 'policy-rejection',
      reasons: ['expired'],
    });
  });

  it('rejects an invalid now, an invalid expiry, and a pending flag that is not set', () => {
    const proposal = preparedProposal();
    expect(() =>
      evaluateApprovalPolicy(confirmation(proposal, { now: '2026-02-31T00:00:00.000Z' })),
    ).not.toThrow();
    expect(
      evaluateApprovalPolicy(confirmation(proposal, { now: '2026-02-31T00:00:00.000Z' })),
    ).toEqual({ kind: 'policy-rejection', reasons: ['invalid-now'] });

    const broken = {
      ...proposal,
      expiresAt: '2026-02-31T00:00:00.000Z',
    } as unknown as TaskCaptureProposal;
    expect(evaluateApprovalPolicy(confirmation(broken))).toEqual({
      kind: 'policy-rejection',
      reasons: ['invalid-expiry'],
    });

    expect(evaluateApprovalPolicy(confirmation(proposal, { pending: false }))).toEqual({
      kind: 'policy-rejection',
      reasons: ['not-pending'],
    });
  });

  it('accepts a caller-supplied execution record without assessing it', () => {
    const outcome = acceptSuppliedExecutionOutcome({
      proposalId: 'proposal_1',
      detail: 'caller record',
    });
    expect(outcome).toEqual({
      kind: 'supplied-execution-outcome',
      callerRecord: { proposalId: 'proposal_1', detail: 'caller record' },
    });
    expect(acceptSuppliedExecutionOutcome({ proposalId: ' ', detail: 'caller record' })).toEqual({
      kind: 'policy-rejection',
      reasons: ['invalid-input'],
    });
  });

  it('keeps the outcome union to the approved kinds', () => {
    expect(outcomeKindCheck).toBe(true);
    expect([...OUTCOME_KINDS]).toEqual([
      'clarification-required',
      'unsupported-capability',
      'policy-rejection',
      'proposal-prepared',
      'eligible-for-execution',
      'supplied-execution-outcome',
    ]);
  });
});
