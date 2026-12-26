import { describe, expect, it } from 'vitest';
import {
  MESSAGE_MAX,
  applyPayload,
  canSend,
  followUpParent,
  itemToTurn,
  phaseOf,
  pollDelayMs,
  pollWaitMs,
  shouldStopPolling,
  type ConversationTurn,
} from '@/lib/core-chat/model';
import { isAlreadyTerminal, noticeForFailure } from '@/lib/core-chat/api';

function turn(overrides: Partial<ConversationTurn>): ConversationTurn {
  return {
    key: 'k',
    requestId: 'k',
    parentRequestId: null,
    kind: 'ask',
    message: 'm',
    answer: null,
    phase: 'answered',
    createdAt: null,
    textRetained: true,
    notice: null,
    idempotencyKey: null,
    pendingApproval: null,
    stillChecking: false,
    executionAvailability: null,
    attachments: [],
    pendingAttachments: [],
    uploadedAttachmentIds: [],
    ...overrides,
  };
}

describe('conversation model (same as Android rc4)', () => {
  it('maps server statuses to phases', () => {
    expect(phaseOf('pending')).toBe('queued');
    expect(phaseOf('running')).toBe('working');
    expect(phaseOf('awaiting_approval')).toBe('needs_approval');
    expect(phaseOf('completed')).toBe('answered');
    expect(phaseOf('failed')).toBe('failed');
    expect(phaseOf('cancelled')).toBe('cancelled');
    expect(phaseOf('outcome_uncertain')).toBe('uncertain');
    expect(phaseOf('something_new')).toBe('working');
  });

  it('stops polling on settled and approval states, with the rc4 schedule', () => {
    for (const s of [
      'completed',
      'failed',
      'cancelled',
      'outcome_uncertain',
      'awaiting_approval',
    ]) {
      expect(shouldStopPolling(s)).toBe(true);
    }
    expect(shouldStopPolling('running')).toBe(false);
    expect([0, 4, 5, 14, 15].map(pollDelayMs)).toEqual([1000, 1000, 2000, 2000, 5000]);
    expect(pollWaitMs(20, 179_000)).toBe(5_000);
    expect(pollWaitMs(20, 180_000)).toBe(15_000);
  });

  it('hides text past retention', () => {
    const t = itemToTurn({
      requestId: 'r1',
      createdAt: '2026-01-01T00:00:00Z',
      status: 'completed',
      kind: 'ask',
      workflowId: 'w',
      message: 'hidden',
      answer: 'hidden',
      textRetained: false,
    });
    expect(t.message).toBeNull();
    expect(t.answer).toBeNull();
  });

  it('names the newest recorded request as the follow-up parent', () => {
    expect(followUpParent([])).toBeNull();
    expect(
      followUpParent([
        turn({ requestId: 'r1' }),
        turn({ requestId: 'r2', phase: 'cancelled' }),
        turn({ requestId: null, phase: 'not_sent' }),
      ]),
    ).toBe('r2');
  });

  it('allows one request at a time unless correcting', () => {
    const active = turn({ phase: 'working' });
    expect(canSend({ draft: 'hi', busy: false, activeTurn: null, correctingKey: null })).toBe(true);
    expect(canSend({ draft: '  ', busy: false, activeTurn: null, correctingKey: null })).toBe(
      false,
    );
    expect(canSend({ draft: 'hi', busy: false, activeTurn: active, correctingKey: null })).toBe(
      false,
    );
    expect(canSend({ draft: 'hi', busy: false, activeTurn: active, correctingKey: 'k' })).toBe(
      true,
    );
    expect(
      canSend({
        draft: 'x'.repeat(MESSAGE_MAX + 1),
        busy: false,
        activeTurn: null,
        correctingKey: null,
      }),
    ).toBe(false);
  });

  it('keeps shown text when a state read omits it, and drops stale approvals', () => {
    const t = turn({
      phase: 'needs_approval',
      answer: 'shown',
      pendingApproval: { approvalId: 'a', summary: 's', expiresAt: 'e', actionHash: 'h' },
    });
    const next = applyPayload(t, { requestId: 'k', status: 'completed', answer: null });
    expect(next.answer).toBe('shown');
    expect(next.pendingApproval).toBeNull();
    expect(next.executionAvailability).toBeNull();
  });

  it('keeps a waiting execution-computer message while the turn is still active', () => {
    const waiting = {
      state: 'waiting' as const,
      title: 'Waiting for execution computer',
      detail: 'This request is waiting for the execution computer to reconnect. You can cancel it.',
    };
    const next = applyPayload(turn({ phase: 'working', stillChecking: true }), {
      requestId: 'k',
      status: 'running',
      executionAvailability: waiting,
    });
    expect(next.executionAvailability).toEqual(waiting);
    expect(next.stillChecking).toBe(true);
  });

  it('treats a 409 cancel as already finished', () => {
    expect(
      isAlreadyTerminal({ ok: false, status: 409, code: 'ALREADY_TERMINAL', reason: 'http' }),
    ).toBe(true);
    expect(isAlreadyTerminal({ ok: false, status: 409, code: 'OTHER', reason: 'http' })).toBe(
      false,
    );
    expect(noticeForFailure({ ok: false, status: 0, code: null, reason: 'offline' })).toBe(
      'offline',
    );
    expect(noticeForFailure({ ok: false, status: 400, code: null, reason: 'http' })).toBe(
      'rejected',
    );
  });
});
