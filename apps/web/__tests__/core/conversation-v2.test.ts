// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { ASK_MESSAGE_MAX, OWNER_PREFIX, ownerMessageFrom, askDescription } from '@/lib/core/ask';
import {
  CONVERSATION_V2_CONTEXT_TURNS,
  CONVERSATION_V2_PAYLOAD_CHARS_MAX,
  assembleConversationV2,
  conversationV2Enabled,
  estimateTokens,
} from '@/lib/core/conversation-v2';
import { conversationFolderInstructions } from '@/lib/core/g1/conversation-knowledge';
import { sha256Hex } from '@/lib/core/digest';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setOperationalLogSinkForTests } from '@/lib/observability/log';
import { POST as turn } from '@/app/api/v1/core/turns/route';

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_conv_v2',
  role: 'owner' as const,
  displayName: 'Owner',
};

function post(body: unknown): Request {
  return new Request('http://127.0.0.1/api/v1/core/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('conversation v2 assembly', () => {
  it('is off unless CORE_CONVERSATION_V2 is exactly true', () => {
    expect(conversationV2Enabled({})).toBe(false);
    expect(conversationV2Enabled({ CORE_CONVERSATION_V2: 'TRUE' })).toBe(false);
    expect(conversationV2Enabled({ CORE_CONVERSATION_V2: 'true' })).toBe(true);
  });

  it('keeps whole turns as chat messages, oldest first, without the 300/600 clipping', () => {
    const longAnswer = 'A'.repeat(3_000);
    const built = assembleConversationV2('And the deposit?', [
      { requestId: 'cr_new', message: 'Furnished, two bedrooms.', answer: longAnswer },
      { requestId: 'cr_old', message: 'Rent for a Burnaby condo?', answer: 'About $3,000.' },
    ]);
    expect(built.included).toEqual(['cr_old', 'cr_new']);
    expect(built.payload.history).toEqual([
      { role: 'user', content: 'Rent for a Burnaby condo?' },
      { role: 'assistant', content: 'About $3,000.' },
      { role: 'user', content: 'Furnished, two bedrooms.' },
      { role: 'assistant', content: longAnswer },
    ]);
    expect(built.payload.message).toBe('And the deposit?');
    expect(JSON.parse(built.json)).toEqual(built.payload);
    expect(built.contextTokens).toBeGreaterThan(estimateTokens(longAnswer));
  });

  it('uses up to 16 turns, newest kept first, inside the token budget', () => {
    const recent = Array.from({ length: 20 }, (_, index) => ({
      requestId: `cr_${index}`,
      message: `Question ${index}`,
      answer: `Answer ${index}`,
    }));
    const built = assembleConversationV2('next', recent);
    expect(built.included).toHaveLength(CONVERSATION_V2_CONTEXT_TURNS);
    expect(built.included.at(-1)).toBe('cr_0');
    const tight = assembleConversationV2(
      'next',
      Array.from({ length: 10 }, (_, index) => ({
        requestId: `cr_${index}`,
        message: 'q',
        answer: 'w'.repeat(8_000),
      })),
    );
    expect(tight.historyTokens).toBeLessThanOrEqual(10_000);
    expect(tight.included.length).toBeLessThan(10);
    expect(tight.included.at(-1)).toBe('cr_0');
    expect(tight.json.length).toBeLessThanOrEqual(CONVERSATION_V2_PAYLOAD_CHARS_MAX);
  });

  it('skips turns with no retained text and carries owner-confirmed instructions', () => {
    const built = assembleConversationV2(
      'Hi',
      [{ requestId: 'cr_gone', message: null, answer: null }],
      [{ label: 'Rental Services', text: 'Use the RTB standard form.' }],
    );
    expect(built.included).toEqual([]);
    expect(built.payload.instructions).toEqual([
      { label: 'Rental Services', text: 'Use the RTB standard form.' },
    ]);
  });

  it('loads the three G1 instruction folders as reference notes', () => {
    const notes = conversationFolderInstructions();
    expect(notes.map((item) => item.label)).toEqual([
      'Rental Services',
      'Documents',
      'Administration',
    ]);
    expect(notes[0]?.text).toContain('never search, scrape or open Craigslist');
    expect(notes.every((item) => item.text.length > 0 && item.text.length <= 4_000)).toBe(true);
  });
});

describe('ask turn with conversation v2', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    setOperationalLogSinkForTests(() => undefined);
  });

  afterEach(async () => {
    setOperationalLogSinkForTests(null);
    delete process.env.CORE_ENABLED;
    delete process.env.CORE_CONVERSATION_V2;
    delete process.env.CORE_G1_RELAY;
    delete process.env.CORE_G1_RELAY_CHAT;
    delete process.env.CORE_G1_UNIFIED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function queued(requestId: string) {
    const rows = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
      `SELECT turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL`,
      requestId,
    );
    const turns = rows[0]?.turns as Array<{
      signals: { domText: string; extractedData: string | null };
    }>;
    return turns[0]!.signals;
  }

  async function answer(requestId: string, text: string, at: string): Promise<void> {
    await db.prisma.coreAuditEvent.create({
      data: {
        id: `ca_answer_${requestId}`,
        organizationId: owner.organizationId,
        actorKind: 'system',
        action: 'step6_answer',
        outcome: 'recorded',
        requestId,
        note: text,
        recordedAt: new Date(at),
      },
    });
    await dbRuntime.markCoreRequestStatus(db.prisma, owner.organizationId, requestId, 'completed');
  }

  async function ask(key: string, message: string, parentRequestId?: string) {
    const response = await turn(
      post({ idempotencyKey: key, kind: 'ask', message, parentRequestId }),
    );
    return (await response.json()) as { requestId: string };
  }

  it('flag off: queues exactly the legacy row (no v2 payload)', async () => {
    const first = await ask('v2-off-0001', 'What is a strata form B?');
    const signals = await queued(first.requestId);
    expect(signals.domText).toBe('Owner:\nWhat is a strata form B?');
    expect(signals.extractedData).toBeNull();
    const execution = await db.prisma.coreExecution.findFirst({
      where: { requestId: first.requestId },
    });
    expect(execution?.contextRefs).toEqual({ conversationRequestIds: [] });
  });

  it('flag on: queues native history, folder notes, and the owner message for recovery', async () => {
    process.env.CORE_CONVERSATION_V2 = 'true';
    const a = await ask('v2-on-a001', 'Showing at 535 E Keith on Saturday, any prep tips?');
    const longAnswer = 'Prep tip. '.repeat(150);
    await answer(a.requestId, longAnswer, '2026-12-15T20:00:00.000Z');
    const b = await ask('v2-on-b001', 'sorry, Sunday not Saturday', a.requestId);
    const signals = await queued(b.requestId);
    const ownerPrompt = `${OWNER_PREFIX}sorry, Sunday not Saturday`;
    expect(signals.domText).toBe(ownerPrompt);
    const payload = JSON.parse(signals.extractedData ?? '{}');
    expect(payload).toMatchObject({
      v: 2,
      message: 'sorry, Sunday not Saturday',
      history: [
        { role: 'user', content: 'Showing at 535 E Keith on Saturday, any prep tips?' },
        { role: 'assistant', content: longAnswer.trim() },
      ],
    });
    expect(payload.instructions).toEqual(conversationFolderInstructions());
    expect(ownerMessageFrom(signals.domText, askDescription('sorry, Sunday not Saturday'))).toBe(
      'sorry, Sunday not Saturday',
    );
    const execution = await db.prisma.coreExecution.findFirst({
      where: { requestId: b.requestId },
    });
    expect(execution?.contextRefs).toMatchObject({
      conversationRequestIds: [a.requestId],
      conversationVersion: 2,
      historyTurns: 1,
      instructionLabels: ['Rental Services', 'Documents', 'Administration'],
    });
    expect(execution?.contextDigest).toBe(sha256Hex(`${ownerPrompt}\n${signals.extractedData}`));
    const note = await db.prisma.coreAuditEvent.findFirst({
      where: { requestId: b.requestId, action: 'ask_enqueued' },
    });
    expect(note?.note).toContain('conversation v2');
    expect(note?.note).not.toContain('Sunday');
  });

  it('accepts a pasted message up to ASK_MESSAGE_MAX and keeps later-turn continuity', async () => {
    process.env.CORE_CONVERSATION_V2 = 'true';
    const pasted = `Please review this email:\n${'Clause text. '.repeat(400)}`
      .slice(0, ASK_MESSAGE_MAX)
      .trim();
    expect(pasted.length).toBeGreaterThan(1_800);
    const first = await ask('v2-paste-0001', pasted);
    const signals = await queued(first.requestId);
    const payload = JSON.parse(signals.extractedData ?? '{}');
    expect(payload.message).toBe(pasted);
    await answer(first.requestId, 'The clause looks standard.', '2026-12-15T20:00:00.000Z');
    const follow = await ask('v2-paste-0002', 'Make that shorter.', first.requestId);
    const next = JSON.parse((await queued(follow.requestId)).extractedData ?? '{}');
    expect(next.history).toEqual([
      { role: 'user', content: pasted },
      { role: 'assistant', content: 'The clause looks standard.' },
    ]);
  });

  it('does not relay ordinary chat while Conversation v2 is on', async () => {
    process.env.CORE_CONVERSATION_V2 = 'true';
    process.env.CORE_G1_UNIFIED = 'true';
    process.env.CORE_G1_RELAY = 'true';
    const asked = await ask('v2-norelays-01', 'Find rental comps for a synthetic Testville condo');
    const signals = await queued(asked.requestId);
    expect(signals.extractedData).toBeTruthy();
    const execution = await db.prisma.coreExecution.findFirst({
      where: { requestId: asked.requestId },
    });
    expect(execution?.engine).toBe('execution-host');
  });

  it('stores a worker answer up to 8,000 characters while other notes stay at 2,000', async () => {
    const a = await ask('v2-note-0001', 'Long answer please');
    const base = {
      organizationId: owner.organizationId,
      actorKind: 'system' as const,
      ownerId: null,
      outcome: 'recorded',
      requestId: a.requestId,
      executionId: null,
      correlationId: null,
    };
    await dbRuntime.createCoreAuditEvent(db.prisma, {
      ...base,
      action: 'step6_answer',
      note: 'x'.repeat(9_000),
    });
    await dbRuntime.createCoreAuditEvent(db.prisma, {
      ...base,
      action: 'other_note',
      note: 'y'.repeat(9_000),
    });
    const answerRow = await db.prisma.coreAuditEvent.findFirst({
      where: { action: 'step6_answer' },
    });
    const otherRow = await db.prisma.coreAuditEvent.findFirst({ where: { action: 'other_note' } });
    expect(answerRow?.note.length).toBe(8_000);
    expect(otherRow?.note.length).toBe(2_000);
  });
});
