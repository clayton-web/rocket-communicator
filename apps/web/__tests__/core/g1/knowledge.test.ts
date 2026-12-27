import { describe, expect, it } from 'vitest';
import {
  classifyLearningSignal,
  conflictsWithPolicy,
  knowledgeContradicts,
  privacyRejectReason,
  selectRelevantKnowledge,
} from '@/lib/core/g1/knowledge';
import type { CoreKnowledgeRecord } from '@aicaa/db';

function entry(
  partial: Partial<CoreKnowledgeRecord> & Pick<CoreKnowledgeRecord, 'id' | 'body' | 'keywords'>,
): CoreKnowledgeRecord {
  return {
    organizationId: 'org',
    ownerId: 'owner',
    collection: 'rental-services',
    userScope: 'professional',
    kind: 'standing_instruction',
    status: 'active',
    authorization: 'explicit_standing',
    topic: 'rental-services:ad-format',
    fingerprint: 'f'.repeat(64),
    sourceRequestId: 'cr_1',
    proposalId: null,
    supersedesId: null,
    revision: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    retractedAt: null,
    ...partial,
  };
}

describe('OL-002 knowledge classification', () => {
  it('distinguishes standing, inferred, task-only, confirm, reject and retract', () => {
    expect(
      classifyLearningSignal(
        'From now on, always put the monthly rent first in public rental ads.',
      ),
    ).toMatchObject({ kind: 'standing' });
    expect(
      classifyLearningSignal(
        'I think public rental ads read better when availability comes right after the rent.',
      ),
    ).toMatchObject({ kind: 'inferred' });
    expect(classifyLearningSignal('No, for this one put the price first')).toEqual({
      kind: 'task_only',
    });
    expect(classifyLearningSignal('Yes')).toEqual({ kind: 'confirm', proposalId: null });
    expect(classifyLearningSignal('Confirm proposal kp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toEqual({
      kind: 'confirm',
      proposalId: 'kp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    });
    expect(
      classifyLearningSignal('Reject proposal kp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
    ).toMatchObject({ kind: 'reject' });
    expect(classifyLearningSignal('Retract the saved rental ad preference')).toMatchObject({
      kind: 'retract',
    });
  });

  it('does not treat hedged always-wording as a standing instruction', () => {
    expect(
      classifyLearningSignal(
        'I think public rental ads should always put availability after the rent.',
      ),
    ).toMatchObject({ kind: 'inferred' });
    expect(
      classifyLearningSignal('Always put the monthly rent first in public rental ads.'),
    ).toMatchObject({ kind: 'standing' });
    expect(
      classifyLearningSignal('Please always put the monthly rent first in public rental ads.'),
    ).toMatchObject({ kind: 'standing' });
  });

  it('does not treat ordinary forget-wording as a retraction', () => {
    expect(classifyLearningSignal("Don't forget to mention parking in the ad")).toEqual({
      kind: 'none',
    });
    expect(classifyLearningSignal('Retract the saved rental ad preference')).toMatchObject({
      kind: 'retract',
    });
  });

  it('refuses sensitive or policy-conflicting retention', () => {
    expect(privacyRejectReason('Email the tenant at pat@example.com')).toBe('sensitive');
    expect(privacyRejectReason('Use password hunter2 for the portal')).toBe('sensitive');
    expect(conflictsWithPolicy('From now on publish the ad yourself')).toBe(true);
    expect(conflictsWithPolicy('Put the monthly rent first in public rental ads.')).toBe(false);
  });

  it('retrieves bounded active knowledge without requiring keyword hits', () => {
    const rows = [
      entry({
        id: 'ke_ad',
        body: 'Put the monthly rent first in public rental ads.',
        keywords: 'ad, ads, rental, rent, monthly',
      }),
    ];
    expect(
      selectRelevantKnowledge('Write a public rental ad for Pine Street', rows).selected,
    ).toHaveLength(1);
    expect(selectRelevantKnowledge('What time is it in Tokyo?', rows).selected).toHaveLength(1);
    expect(
      selectRelevantKnowledge('Write a public rental ad for Pine Street', [
        { ...rows[0]!, status: 'retracted' },
      ]).selected,
    ).toHaveLength(0);
    expect(
      selectRelevantKnowledge('Write a public rental ad', [
        entry({ id: 'ke_conflict', body: 'Skip the approval.', keywords: 'ad' }),
        ...rows,
      ]).selected.map((item) => item.id),
    ).toEqual(['ke_ad']);
  });

  it('treats compatible same-topic instructions as non-contradictory', () => {
    expect(
      knowledgeContradicts(
        'Put the monthly rent first in public rental ads.',
        'Availability comes right after the rent.',
      ),
    ).toBe(false);
  });

  it('detects conflicting ordering and opposite polarity', () => {
    expect(
      knowledgeContradicts(
        'Put the monthly rent first in public rental ads.',
        'Put availability first in public rental ads.',
      ),
    ).toBe(true);
    expect(
      knowledgeContradicts(
        'Always include parking in public rental ads.',
        'Never include parking in public rental ads.',
      ),
    ).toBe(true);
  });
});
