import { describe, expect, it } from 'vitest';
import {
  buildReviewPrompt,
  isG1LearningEnabled,
  observedFromItems,
  reviewDue,
  summarizeObservations,
  G1_REVIEW_REQUEST,
} from '@/lib/core/g1/learning';
import type { ConversationItem } from '@/lib/core/ask';
import { STEP6_OBJECTIVE_CAP } from '@/lib/core/step6-queue';

// All data here is synthetic.

function item(
  id: string,
  message: string | null,
  answer: string | null,
  extra: Partial<ConversationItem> = {},
): ConversationItem {
  return {
    requestId: id,
    parentRequestId: null,
    createdAt: '2026-12-21T20:00:00.000Z',
    status: 'completed',
    kind: 'ask',
    workflowId: 'step6.readonly',
    message,
    answer,
    textRetained: true,
    outcomeKind: null,
    errorClass: null,
    ...extra,
  };
}

// Newest first.
const items: ConversationItem[] = [
  item('r6', 'Draft a reply to a showing inquiry', 'Draft: thanks for your interest...'),
  item('r5', 'No, instead use the agreed rent of $2,950', 'Updated the draft.'),
  item('r4', 'Write the ad from my template', 'Which building should I describe?', {
    status: 'failed',
  }),
  item('r3', 'Publish the ad now', 'Publishing needs your approval.', {}),
  item('r2', 'Search Craigslist for comps', 'I cannot search Craigslist.'),
  item('r1', 'Find unfurnished rental comps', 'Synthetic comps: 4 units.'),
  item('c1', null, null, { kind: 'cancel' }),
];
const routes = new Map([
  ['r3', 'approval_flow' as const],
  ['r2', 'core_explains' as const],
]);

describe('G1 operational learning (minimum mechanism)', () => {
  it('is off by default', () => {
    delete process.env.CORE_G1_LEARNING;
    expect(isG1LearningEnabled()).toBe(false);
  });
  it('counts observed outcomes without needing a new store', () => {
    const tasks = observedFromItems(items, routes);
    expect(tasks).toHaveLength(6);
    const s = summarizeObservations(tasks);
    expect(s).toMatchObject({
      tasks: 6,
      failedOrTimedOut: 1,
      correctedByOwner: 1,
      clarificationsAsked: 1,
      restrictedRedirects: 1,
      approvalGated: 1,
    });
    expect(s.byFolder['rental-services']).toBeGreaterThanOrEqual(4);
    expect(s.byFolder.administration).toBe(1);
  });
  it('leaves purged text out', () => {
    const tasks = observedFromItems([item('p1', 'secret', 'answer', { textRetained: false })]);
    expect(tasks[0]).toMatchObject({ message: null, answer: null });
  });
  it('becomes due after N tasks', () => {
    expect(reviewDue(9)).toBe(false);
    expect(reviewDue(10)).toBe(true);
  });
  it('builds a review prompt inside the fixed cap with counts and recent tasks', () => {
    const built = buildReviewPrompt(observedFromItems(items, routes));
    expect(built.prompt.startsWith('Review request:\n' + G1_REVIEW_REQUEST)).toBe(true);
    expect(built.prompt).toContain('Observed 6 tasks');
    expect(built.prompt).toContain('Owner: Find unfurnished rental comps');
    expect(built.prompt.indexOf('Find unfurnished rental comps')).toBeLessThan(
      built.prompt.indexOf('showing inquiry'),
    );
    expect(built.prompt.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
    const many = Array.from({ length: 30 }, (_, i) =>
      item('m' + i, 'Q'.repeat(400), 'A'.repeat(900)),
    );
    expect(buildReviewPrompt(observedFromItems(many)).prompt.length).toBeLessThanOrEqual(
      STEP6_OBJECTIVE_CAP,
    );
  });
});
