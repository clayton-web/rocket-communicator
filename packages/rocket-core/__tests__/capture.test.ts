import { describe, expect, it } from 'vitest';
import {
  preparePropertyLinkedTask,
  type PolicyConfig,
  type PrepareCaptureInput,
  type PropertyCandidate,
} from '../src/index.js';

const NOW = '2026-06-15T16:00:00.000Z';
const POLICY: PolicyConfig = { proposalValidityMs: 3_600_000 };

function properties(...ids: string[]): PropertyCandidate[] {
  return ids.map((propertyId) => ({ propertyId, label: `Label ${propertyId}` }));
}

function input(overrides: Partial<PrepareCaptureInput> = {}): PrepareCaptureInput {
  return {
    now: NOW,
    policy: POLICY,
    interpretation: {
      capability: 'property-linked-task-capture',
      propertyReference: 'property_1',
      taskDescription: 'Inspect the roof',
      followUpAt: '2026-06-20T15:00:00.000Z',
    },
    authorizedProperties: properties('property_1', 'property_2'),
    proposalId: 'proposal_1',
    actorId: 'actor_1',
    organizationId: 'org_1',
    version: 1,
    integrityEvidence: { value: 'evidence_1' },
    ...overrides,
  };
}

describe('property-linked task capture', () => {
  it('returns the same proposal for the same supplied input and now', () => {
    const request = input();
    const first = preparePropertyLinkedTask(request);
    const second = preparePropertyLinkedTask(request);
    expect(second).toEqual(first);
    expect(first.kind).toBe('proposal-prepared');
  });

  it('prepares a structured proposal for the supported capability', () => {
    const outcome = preparePropertyLinkedTask(input());
    expect(outcome.kind).toBe('proposal-prepared');
    if (outcome.kind !== 'proposal-prepared') return;
    expect(outcome.proposal).toMatchObject({
      proposalId: 'proposal_1',
      version: 1,
      organizationId: 'org_1',
      actorId: 'actor_1',
      capability: 'property-linked-task-capture',
      actionType: 'capture-property-linked-task',
      propertyId: 'property_1',
      integrityEvidence: { value: 'evidence_1' },
    });
    expect(outcome.proposal.payload.taskDescription).toBe('Inspect the roof');
    expect(outcome.proposal.payload.followUpAt?.canonical).toBe('2026-06-20T15:00:00.000Z');
    expect(outcome.proposal.expiresAt).toEqual({
      canonical: '2026-06-15T17:00:00.000Z',
      epochMilliseconds: Date.parse('2026-06-15T17:00:00.000Z'),
    });
  });

  it('returns unsupported-capability for every other capability', () => {
    for (const capability of ['maintenance', 'owner-resolution', 'gmail-review', 'reminder']) {
      const outcome = preparePropertyLinkedTask(
        input({
          interpretation: { capability, taskDescription: 'Inspect the roof' },
          now: 'not-a-time',
        }),
      );
      expect(outcome).toEqual({ kind: 'unsupported-capability', capability });
    }
  });

  it('requests clarification when the task description is missing', () => {
    const outcome = preparePropertyLinkedTask(
      input({
        interpretation: {
          capability: 'property-linked-task-capture',
          propertyReference: 'property_1',
          taskDescription: '   ',
        },
      }),
    );
    expect(outcome.kind).toBe('clarification-required');
    if (outcome.kind !== 'clarification-required') return;
    expect(outcome.gaps).toEqual([{ code: 'missing-task-description' }]);
    expect(outcome.requests).toEqual(['Provide the task description.']);
  });

  it('requests clarification when no authorized property id is supplied', () => {
    const outcome = preparePropertyLinkedTask(
      input({
        interpretation: {
          capability: 'property-linked-task-capture',
          taskDescription: 'Inspect the roof',
        },
        authorizedProperties: [],
      }),
    );
    expect(outcome.kind).toBe('clarification-required');
    if (outcome.kind !== 'clarification-required') return;
    expect(outcome.gaps).toEqual([{ code: 'missing-property' }]);
  });

  it('requests clarification for an ambiguous property without matching a label', () => {
    const outcome = preparePropertyLinkedTask(
      input({
        interpretation: {
          capability: 'property-linked-task-capture',
          propertyReference: 'Harbor',
          taskDescription: 'Inspect the roof',
        },
        authorizedProperties: [
          { propertyId: 'property_1', label: 'Harbor House' },
          { propertyId: 'property_2', label: 'Harbor Annex' },
        ],
      }),
    );
    expect(outcome.kind).toBe('clarification-required');
    if (outcome.kind !== 'clarification-required') return;
    expect(outcome.gaps).toEqual([
      {
        code: 'ambiguous-property',
        candidatePropertyIds: ['property_1', 'property_2'],
      },
    ]);
    expect(outcome.requests).toEqual(['Choose one authorized property id.']);
  });

  it('does not choose the only candidate unless its property id was supplied exactly', () => {
    const ambiguous = preparePropertyLinkedTask(
      input({
        interpretation: {
          capability: 'property-linked-task-capture',
          propertyReference: 'Harbor House',
          taskDescription: 'Inspect the roof',
        },
        authorizedProperties: [{ propertyId: 'property_1', label: 'Harbor House' }],
      }),
    );
    expect(ambiguous.kind).toBe('clarification-required');

    const exact = preparePropertyLinkedTask(
      input({
        interpretation: {
          capability: 'property-linked-task-capture',
          propertyReference: 'property_1',
          taskDescription: 'Inspect the roof',
        },
        authorizedProperties: [{ propertyId: 'property_1', label: 'Harbor House' }],
      }),
    );
    expect(exact.kind).toBe('proposal-prepared');
    if (exact.kind !== 'proposal-prepared') return;
    expect(exact.proposal.propertyId).toBe('property_1');
  });

  it('uses a selected property id only when it is in the supplied set', () => {
    const prepared = preparePropertyLinkedTask(
      input({
        selectedPropertyId: 'property_2',
        interpretation: {
          capability: 'property-linked-task-capture',
          propertyReference: 'property_1',
          taskDescription: 'Inspect the roof',
        },
      }),
    );
    expect(prepared.kind).toBe('proposal-prepared');
    if (prepared.kind !== 'proposal-prepared') return;
    expect(prepared.proposal.propertyId).toBe('property_2');

    const rejected = preparePropertyLinkedTask(input({ selectedPropertyId: 'property_9' }));
    expect(rejected).toEqual({
      kind: 'policy-rejection',
      reasons: ['property-not-authorized'],
    });
  });

  it('requests every missing fact and does not prepare a proposal', () => {
    const outcome = preparePropertyLinkedTask(
      input({
        interpretation: { capability: 'property-linked-task-capture' },
        authorizedProperties: properties('property_2', 'property_1'),
      }),
    );
    expect(outcome.kind).toBe('clarification-required');
    if (outcome.kind !== 'clarification-required') return;
    expect(outcome.gaps.map((gap) => gap.code)).toEqual([
      'ambiguous-property',
      'missing-task-description',
    ]);
  });

  it('returns a typed rejection for invalid input and does not throw', () => {
    const cases: PrepareCaptureInput[] = [
      input({ interpretation: null }),
      input({ now: '2026-02-31T00:00:00.000Z' }),
      input({ version: 0 }),
      input({ version: 1.5 }),
      input({ proposalId: ' ' }),
      input({ integrityEvidence: { value: '' } }),
      input({ policy: { proposalValidityMs: 0 } }),
      input({
        interpretation: {
          capability: 'property-linked-task-capture',
          propertyReference: 'property_1',
          taskDescription: 'Inspect the roof',
          followUpAt: '2026-06-20',
        },
      }),
    ];
    for (const request of cases) {
      expect(() => preparePropertyLinkedTask(request)).not.toThrow();
      expect(preparePropertyLinkedTask(request).kind).toBe('policy-rejection');
    }
    expect(preparePropertyLinkedTask(input({ now: '2026-02-31T00:00:00.000Z' }))).toEqual({
      kind: 'policy-rejection',
      reasons: ['invalid-now'],
    });
    expect(
      preparePropertyLinkedTask(
        input({
          interpretation: {
            capability: 'property-linked-task-capture',
            propertyReference: 'property_1',
            taskDescription: 'Inspect the roof',
            followUpAt: '2026-06-20T15:00:00-07:00',
          },
        }),
      ),
    ).toEqual({ kind: 'policy-rejection', reasons: ['invalid-follow-up'] });
  });
});
