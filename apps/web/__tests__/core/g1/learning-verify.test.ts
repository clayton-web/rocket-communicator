import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyApprovedFolderEdit,
  buildReviewPrompt,
  isG1LearningEnabled,
  observedFromItems,
  parseReviewAnswer,
  proposeFolderEdit,
  reviewTrigger,
  routeFromRefs,
  summarizeObservations,
} from '@/lib/core/g1/learning';
import type { ConversationItem } from '@/lib/core/ask';
import { STEP6_OBJECTIVE_CAP } from '@/lib/core/step6-queue';

// Learning verification with synthetic interaction records (CORE_G1_LEARNING stays off).

function item(
  i: number,
  message: string,
  answer: string | null,
  status = 'completed',
): ConversationItem {
  return {
    requestId: 'syn' + i,
    parentRequestId: null,
    createdAt: new Date(Date.UTC(2026, 11, 21, 18, i)).toISOString(),
    status,
    kind: 'ask',
    workflowId: 'step6.readonly',
    message,
    answer,
    textRetained: true,
    outcomeKind: null,
    errorClass: null,
  } as ConversationItem;
}

// Ten synthetic tasks, newest first, mixing relayed and Core turns.
const items: ConversationItem[] = [
  item(10, 'Draft a rental ad for the synthetic Testville condo', 'Draft ad: bright 2 bed...'),
  item(9, 'No, instead use the agreed rent of $2,950', 'Updated the rent to $2,950.'),
  item(8, 'Suggest a rent for the Testville condo', 'Suggested $2,900.'),
  item(7, 'Find rental comps for the synthetic Testville condo', 'Synthetic comps: 4 units.'),
  item(
    6,
    'Pull comps from Craigslist for unit 7',
    'Craigslist is not a permitted source; I used others.',
  ),
  item(5, 'Publish the ad now', 'Ready to publish; please confirm in the approval card.'),
  item(4, 'Prepare a tenancy agreement draft for unit 7', 'Which start date should I use?'),
  item(3, 'Reply to the showing inquiry for unit 7', 'Draft reply ready.'),
  item(2, 'Find rental comps for a synthetic loft', null, 'failed'),
  item(1, 'What time is it in Tokyo?', 'About 11 AM.'),
];
const routes = new Map([
  ['syn6', routeFromRefs({ g1Route: 'core_explains' })],
  ['syn5', routeFromRefs({ g1Route: 'approval_flow' })],
  // Relay executions record g1Route 'assistant' like Core turns.
  ['syn7', routeFromRefs({ g1Route: 'assistant', relay: { botId: 'research' } })],
]);

describe('G1 learning verification (synthetic)', () => {
  it('is off by default', () => {
    expect(isG1LearningEnabled()).toBe(false);
  });

  it('triggers after every 10 tasks or when the owner asks', () => {
    expect(reviewTrigger('Find comps for unit 9', 9)).toBeNull();
    expect(reviewTrigger('Find comps for unit 9', 10)).toBe('task_count');
    expect(reviewTrigger('Please review my recent tasks', 2)).toBe('owner_request');
    expect(reviewTrigger('What could I do better with Rocket?', 0)).toBe('owner_request');
  });

  it('summarizes the ten tasks with counts only and builds one capped prompt', () => {
    const tasks = observedFromItems(items, routes);
    const s = summarizeObservations(tasks);
    expect(s).toMatchObject({
      tasks: 10,
      completed: 9,
      failedOrTimedOut: 1,
      correctedByOwner: 1,
      clarificationsAsked: 1,
      restrictedRedirects: 1,
      approvalGated: 1,
    });
    const review = buildReviewPrompt(tasks);
    expect(review.prompt.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
    expect(review.prompt.startsWith('Review request:')).toBe(true);
    expect(review.prompt).toContain('Observed 10 tasks');
    expect(review.prompt).toContain('up to three specific questions');
    expect(review.prompt).toContain('up to three recommendations');
    expect(review.prompt).toContain('do not change any instruction or bot yourself');
  });

  it('keeps at most three questions and three recommendations from any answer', () => {
    const answer = [
      '(1) Comps and the ad went well; one rent correction.',
      '(2) Questions:',
      '1) Do you always want unfurnished comps first?',
      '2) Should the ad state pets policy?',
      '3) Which start date is your default?',
      '4) Extra question?',
      '(3) Recommendations:',
      '- Put the agreed-rent rule in Rental Services / pricing.',
      '- Give the research bot the documents folder.',
      '- Ask for the start date up front.',
      '- Extra recommendation.',
      '- Another extra.',
    ].join('\n');
    const parts = parseReviewAnswer(answer);
    expect(parts.questions).toHaveLength(3);
    expect(parts.recommendations).toHaveLength(3);
    expect(parts.questions[0]).toBe('Do you always want unfurnished comps first?');
  });

  it('proposes folder edits only and applies one only on explicit approval', () => {
    const file = path.join(process.cwd(), 'lib/core/g1/instructions/rental-services.md');
    const before = readFileSync(file, 'utf8');
    const current = before.split('\n').find((l) => l.trim().length > 20 && !l.startsWith('#'))!;
    const proposal = proposeFolderEdit({
      id: 'fe-1',
      folder: 'rental-services',
      section: 'pricing',
      current,
      proposed: current + ' Use the owner-agreed rent once stated.',
      reason: 'Owner corrected the rent once in 10 tasks.',
    });
    expect(proposal.status).toBe('proposed');
    expect(applyApprovedFolderEdit(before, proposal, null)).toEqual({
      applied: false,
      reason: 'not_approved',
    });
    expect(
      applyApprovedFolderEdit(before, proposal, { proposalId: 'fe-1', decision: 'rejected' }),
    ).toEqual({
      applied: false,
      reason: 'not_approved',
    });
    expect(
      applyApprovedFolderEdit(before, proposal, { proposalId: 'fe-2', decision: 'approved' }),
    ).toEqual({
      applied: false,
      reason: 'wrong_proposal',
    });
    expect(
      applyApprovedFolderEdit('changed text', proposal, {
        proposalId: 'fe-1',
        decision: 'approved',
      }),
    ).toEqual({
      applied: false,
      reason: 'stale',
    });
    const ok = applyApprovedFolderEdit(before, proposal, {
      proposalId: 'fe-1',
      decision: 'approved',
    });
    expect(ok.applied).toBe(true);
    if (ok.applied) expect(ok.text).toContain('Use the owner-agreed rent once stated.');
    // Nothing is written: the folder file is unchanged.
    expect(readFileSync(file, 'utf8')).toBe(before);
  });
});
