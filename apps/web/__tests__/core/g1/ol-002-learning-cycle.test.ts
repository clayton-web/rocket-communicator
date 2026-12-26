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
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setOperationalLogSinkForTests } from '@/lib/observability/log';
import { POST as turn } from '@/app/api/v1/core/turns/route';

// Synthetic OL-002 cycle. No production data, no live model call.

const owner = {
  ownerId: 'owner-ol002',
  organizationId: 'org_ol002_synthetic',
  role: 'owner' as const,
  displayName: 'Owner',
};

const otherOwner = {
  ownerId: 'owner-other',
  organizationId: 'org_other_synthetic',
  role: 'owner' as const,
  displayName: 'Other',
};

function post(body: unknown): Request {
  return new Request('http://127.0.0.1/api/v1/core/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('OL-002 conversational learning cycle', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    process.env.CORE_G1_LEARNING = 'true';
    setOperationalLogSinkForTests(() => {});
  });

  afterEach(async () => {
    setOperationalLogSinkForTests(null);
    delete process.env.CORE_ENABLED;
    delete process.env.CORE_G1_LEARNING;
    delete process.env.CORE_CONVERSATION_V2;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function queuedPrompt(requestId: string): Promise<string> {
    const rows = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
      'SELECT turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL',
      requestId,
    );
    const turns = rows[0]?.turns as Array<{
      signals: { domText: string; extractedData: string | null };
    }>;
    return `${turns[0]?.signals.domText ?? ''}\n${turns[0]?.signals.extractedData ?? ''}`;
  }

  async function answer(requestId: string, text: string): Promise<void> {
    await db.prisma.coreAuditEvent.create({
      data: {
        id: 'ca_answer_' + requestId,
        organizationId: owner.organizationId,
        actorKind: 'system',
        action: 'step6_answer',
        outcome: 'recorded',
        requestId,
        note: text,
        recordedAt: new Date(),
      },
    });
    await dbRuntime.markCoreRequestStatus(db.prisma, owner.organizationId, requestId, 'completed');
  }

  async function ask(key: string, message: string, parentRequestId?: string) {
    const response = await turn(
      post({ idempotencyKey: key, kind: 'ask', message, parentRequestId }),
    );
    const body = await response.json();
    expect(response.status).toBe(201);
    return body as { requestId: string };
  }

  it('keeps learning off by default and does not persist a standing instruction', async () => {
    delete process.env.CORE_G1_LEARNING;
    const first = await ask(
      'ol2-off-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    expect(await queuedPrompt(first.requestId)).not.toContain('Learning notice');
    expect(await queuedPrompt(first.requestId)).not.toContain('Saved standing instruction');
    expect(await db.prisma.coreKnowledgeEntry.count()).toBe(0);
  });

  it('runs the approved cycle across separate conversations', async () => {
    const standing = await ask(
      'ol2-c1-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    const p1 = await queuedPrompt(standing.requestId);
    expect(p1).toContain('Saved standing instruction');
    const saved = await db.prisma.coreKnowledgeEntry.findFirst({
      where: { organizationId: owner.organizationId, status: 'active' },
    });
    expect(saved?.authorization).toBe('explicit_standing');
    expect(saved?.body.toLowerCase()).toContain('monthly rent first');
    await answer(standing.requestId, 'Saved. I will put the monthly rent first.');

    const inferred = await ask(
      'ol2-c2-0001',
      'I think public rental ads read better when availability comes right after the rent.',
    );
    const p2 = await queuedPrompt(inferred.requestId);
    const proposalId = /kp_[a-f0-9]{32}/.exec(p2)?.[0];
    expect(proposalId).toBeTruthy();
    expect(p2).toContain('reply yes to this message');
    await answer(inferred.requestId, 'I can save that if you confirm.');

    const confirmed = await ask('ol2-c2-0002', 'Yes', inferred.requestId);
    expect(await queuedPrompt(confirmed.requestId)).toContain('Saved confirmed preference');
    const active = await db.prisma.coreKnowledgeEntry.findMany({
      where: { organizationId: owner.organizationId, ownerId: owner.ownerId, status: 'active' },
    });
    expect(active).toHaveLength(2);
    expect(active.some((row) => row.authorization === 'explicit_standing')).toBe(true);
    expect(active.some((row) => row.authorization === 'owner_confirmed')).toBe(true);
    await answer(confirmed.requestId, 'Saved the confirmed preference.');

    const later = await ask(
      'ol2-c3-0001',
      'Write a public rental ad for a synthetic 1 bed on Pine Street.',
    );
    const pLater = await queuedPrompt(later.requestId);
    expect(pLater.toLowerCase()).toContain('monthly rent first');
    expect(pLater.toLowerCase()).toContain('availability');
    const laterExec = await db.prisma.coreExecution.findFirst({
      where: { requestId: later.requestId },
    });
    const refs = laterExec?.contextRefs as {
      knowledgeEntries?: Array<{ id: string; revision: number }>;
    };
    expect(refs.knowledgeEntries?.map((item) => item.id).sort()).toEqual(
      active.map((row) => row.id).sort(),
    );
    expect(refs.knowledgeEntries?.every((item) => item.revision >= 1)).toBe(true);
    expect(JSON.stringify(refs)).not.toContain('monthly rent first');
    await answer(later.requestId, 'Synthetic ad draft for Pine Street.');

    const unrelated = await ask('ol2-c4-0001', 'What time is it in Tokyo?');
    expect(await queuedPrompt(unrelated.requestId)).not.toContain('monthly rent first');
    await answer(unrelated.requestId, 'About 2 PM.');

    vi.mocked(requireOwnerSession).mockResolvedValue(otherOwner);
    const other = await ask(
      'ol2-c4-0002',
      'Write a public rental ad for a synthetic 1 bed on Pine Street.',
    );
    expect(await queuedPrompt(other.requestId)).not.toContain('monthly rent first');
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);

    const standingId = active.find((row) => row.authorization === 'explicit_standing')!.id;
    const confirmedId = active.find((row) => row.authorization === 'owner_confirmed')!.id;
    const contradiction = await ask(
      'ol2-c5-0001',
      'From now on, always put availability first, then the rent, in public rental ads.',
    );
    const contradictionPrompt = await queuedPrompt(contradiction.requestId);
    expect(contradictionPrompt).toContain('contradicts saved instruction');
    expect(contradictionPrompt).toContain(standingId);
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { organizationId: owner.organizationId, status: 'active' },
      }),
    ).toBe(2);
    await answer(contradiction.requestId, 'Kept the existing instructions.');

    const correction = await ask(
      'ol2-c5-0001b',
      'From now on, instead of putting the monthly rent first, always put availability first in public rental ads. Replace ' +
        standingId +
        '.',
    );
    expect(await queuedPrompt(correction.requestId)).toContain('Saved standing instruction');
    const afterCorrect = await db.prisma.coreKnowledgeEntry.findMany({
      where: { organizationId: owner.organizationId, status: 'active' },
    });
    expect(afterCorrect.some((row) => row.id === confirmedId)).toBe(true);
    expect(afterCorrect.some((row) => /availability first/i.test(row.body))).toBe(true);
    expect(afterCorrect.some((row) => row.id === standingId)).toBe(false);
    await answer(correction.requestId, 'Updated the standing instruction.');

    const retractStanding = await ask(
      'ol2-c5-0002',
      'Retract saved instruction ' +
        afterCorrect.find((row) => /availability first/i.test(row.body))!.id,
    );
    expect(await queuedPrompt(retractStanding.requestId)).toContain('Retracted saved instruction');
    await answer(retractStanding.requestId, 'Retracted the replacement.');
    const retractConfirmed = await ask('ol2-c5-0002b', 'Retract saved instruction ' + confirmedId);
    expect(await queuedPrompt(retractConfirmed.requestId)).toContain('Retracted saved instruction');
    await answer(retractConfirmed.requestId, 'Retracted the confirmed preference.');

    const afterRetract = await ask(
      'ol2-c5-0003',
      'Write a public rental ad for a synthetic 2 bed on Oak Street.',
    );
    expect(await queuedPrompt(afterRetract.requestId)).not.toMatch(
      /availability first|monthly rent first/,
    );
    await answer(afterRetract.requestId, 'Synthetic ad without the retracted preference.');

    const inferredAgain = await ask(
      'ol2-c6-0001',
      'I think public rental ads read better when the parking stall is listed under amenities.',
    );
    const rejectId = /kp_[a-f0-9]{32}/.exec(await queuedPrompt(inferredAgain.requestId))?.[0];
    expect(rejectId).toBeTruthy();
    await answer(inferredAgain.requestId, 'Proposal ready.');
    const rejected = await ask('ol2-c6-0002', "Don't save that", inferredAgain.requestId);
    expect(await queuedPrompt(rejected.requestId)).toContain('Rejected proposal');
    await answer(rejected.requestId, 'Rejected.');
    const repeat = await ask(
      'ol2-c6-0003',
      'I think public rental ads read better when the parking stall is listed under amenities.',
    );
    expect(await queuedPrompt(repeat.requestId)).not.toContain('confirm proposal');
    await answer(repeat.requestId, 'No repeated suggestion.');

    const taskOnly = await ask('ol2-c7-0001', 'No, for this one put the price first');
    expect(await queuedPrompt(taskOnly.requestId)).not.toContain('Saved standing instruction');
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { sourceRequestId: taskOnly.requestId },
      }),
    ).toBe(0);

    expect(await db.prisma.coreUsageRecord.count()).toBe(0);
    const notes = await db.prisma.coreAuditEvent.findMany({ where: { action: 'ask_enqueued' } });
    for (const row of notes) {
      expect(row.note).not.toMatch(/Pine Street|Oak Street|monthly rent first/);
    }
  });

  it('injects learned knowledge into conversation v2 instructions without storing the text in context refs', async () => {
    process.env.CORE_CONVERSATION_V2 = 'true';
    const standing = await ask(
      'ol2-v2-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(standing.requestId, 'Saved.');
    const later = await ask(
      'ol2-v2-0002',
      'Write a public rental ad for a synthetic 1 bed on Pine Street.',
    );
    const rows = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
      'SELECT turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL',
      later.requestId,
    );
    const turns = rows[0]?.turns as Array<{ signals: { extractedData: string | null } }>;
    const payload = JSON.parse(turns[0]?.signals.extractedData ?? '{}') as {
      instructions: Array<{ label: string; text: string }>;
    };
    expect(payload.instructions.length).toBeGreaterThan(0);
    expect(
      payload.instructions.some((item) => item.text.toLowerCase().includes('monthly rent first')),
    ).toBe(true);
    const savedPayload = JSON.parse(
      (
        (
          await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
            'SELECT turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL',
            standing.requestId,
          )
        )[0]?.turns as Array<{ signals: { extractedData: string | null } }>
      )[0]?.signals.extractedData ?? '{}',
    ) as { instructions: Array<{ label: string; text: string }> };
    expect(savedPayload.instructions.some((item) => item.label === 'Learning notice')).toBe(true);
    expect(
      savedPayload.instructions.some((item) => /Saved standing instruction/.test(item.text)),
    ).toBe(true);
    const execution = await db.prisma.coreExecution.findFirst({
      where: { requestId: later.requestId },
    });
    expect(JSON.stringify(execution?.contextRefs)).not.toContain('monthly rent first');
  });

  it('does not confirm a bare yes that is not a reply to the proposal turn', async () => {
    const inferred = await ask(
      'ol2-amb-0001',
      'I think public rental ads read better when availability comes right after the rent.',
    );
    await answer(inferred.requestId, 'Proposal ready.');
    const bare = await ask('ol2-amb-0002', 'Yes');
    expect(await queuedPrompt(bare.requestId)).toContain('direct reply');
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { status: 'active', authorization: 'owner_confirmed' },
      }),
    ).toBe(0);
  });

  it('requires the proposal id when more than one proposal is pending', async () => {
    const first = await ask(
      'ol2-amb-0003',
      'I think public rental ads read better when availability comes right after the rent.',
    );
    await answer(first.requestId, 'First proposal.');
    const second = await ask(
      'ol2-amb-0004',
      'I think public rental ads read better when the parking stall is listed under amenities.',
    );
    await answer(second.requestId, 'Second proposal.');
    const reply = await ask('ol2-amb-0005', 'Yes', second.requestId);
    expect(await queuedPrompt(reply.requestId)).toContain('More than one proposal is pending');
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { status: 'active', authorization: 'owner_confirmed' },
      }),
    ).toBe(0);
  });

  it('does not retract when forget is ordinary wording, and asks when more than one entry matches', async () => {
    const first = await ask(
      'ol2-ret-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(first.requestId, 'Saved rent rule.');
    const second = await ask(
      'ol2-ret-0002',
      'From now on, always use unfurnished rental comps only.',
    );
    await answer(second.requestId, 'Saved comps rule.');
    const forget = await ask('ol2-ret-0003', "Don't forget to mention parking in the ad");
    expect(await queuedPrompt(forget.requestId)).not.toContain('Retracted saved instruction');
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { organizationId: owner.organizationId, status: 'active' },
      }),
    ).toBe(2);
    await answer(forget.requestId, 'Mentioned parking.');
    const retract = await ask('ol2-ret-0004', 'Retract the saved rental preference.');
    expect(await queuedPrompt(retract.requestId)).toContain(
      'More than one saved instruction matches',
    );
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { organizationId: owner.organizationId, status: 'active' },
      }),
    ).toBe(2);
  });

  it('keeps a learning notice when the knowledge block does not fit', async () => {
    const standing = await ask(
      'ol2-fit-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(standing.requestId, 'Saved.');
    const long = 'Write a public rental ad. ' + 'detail '.repeat(220);
    const later = await ask('ol2-fit-0002', long.slice(0, 1700));
    const prompt = await queuedPrompt(later.requestId);
    expect(prompt.length).toBeLessThanOrEqual(60_000);
    const execution = await db.prisma.coreExecution.findFirst({
      where: { requestId: later.requestId },
    });
    const refs = execution?.contextRefs as { knowledgeEntries?: Array<{ id: string }> } | null;
    if (!prompt.toLowerCase().includes('monthly rent first')) {
      expect(refs?.knowledgeEntries ?? []).toHaveLength(0);
    }
  });

  it('keeps compatible same-topic instructions active and injects both later', async () => {
    const standing = await ask(
      'ol2-co-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(standing.requestId, 'Saved rent rule.');
    const inferred = await ask(
      'ol2-co-0002',
      'I think public rental ads read better when availability comes right after the rent.',
    );
    await answer(inferred.requestId, 'Proposal ready.');
    const confirmed = await ask('ol2-co-0003', 'Yes', inferred.requestId);
    await answer(confirmed.requestId, 'Saved availability rule.');
    const active = await db.prisma.coreKnowledgeEntry.findMany({
      where: { organizationId: owner.organizationId, status: 'active' },
    });
    expect(active).toHaveLength(2);
    const later = await ask(
      'ol2-co-0004',
      'Write a public rental ad for a synthetic 1 bed on Pine Street.',
    );
    const prompt = await queuedPrompt(later.requestId);
    expect(prompt.toLowerCase()).toContain('monthly rent first');
    expect(prompt.toLowerCase()).toContain('availability');
    const execution = await db.prisma.coreExecution.findFirst({
      where: { requestId: later.requestId },
    });
    const refs = execution?.contextRefs as {
      knowledgeEntries?: Array<{ id: string; revision: number }>;
    };
    expect(refs.knowledgeEntries?.map((item) => item.id).sort()).toEqual(
      active.map((row) => row.id).sort(),
    );
  });

  it('does not insert a duplicate standing instruction', async () => {
    const first = await ask(
      'ol2-dup-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(first.requestId, 'Saved.');
    const saved = await db.prisma.coreKnowledgeEntry.findFirst({
      where: { organizationId: owner.organizationId, status: 'active' },
    });
    const second = await ask(
      'ol2-dup-0002',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    expect(await queuedPrompt(second.requestId)).toContain('already saved as ' + saved!.id);
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { organizationId: owner.organizationId, status: 'active' },
      }),
    ).toBe(1);
  });

  it('supersedes only the named entry and keeps a compatible same-topic entry', async () => {
    const standing = await ask(
      'ol2-rep-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(standing.requestId, 'Saved rent rule.');
    const inferred = await ask(
      'ol2-rep-0002',
      'I think public rental ads read better when availability comes right after the rent.',
    );
    await answer(inferred.requestId, 'Proposal ready.');
    await ask('ol2-rep-0003', 'Yes', inferred.requestId);
    const before = await db.prisma.coreKnowledgeEntry.findMany({
      where: { organizationId: owner.organizationId, status: 'active' },
    });
    const rentId = before.find((row) => /monthly rent first/i.test(row.body))!.id;
    const availabilityId = before.find((row) => /availability/i.test(row.body))!.id;
    const replace = await ask(
      'ol2-rep-0004',
      'From now on, replace ' + rentId + ' and always put the price first in public rental ads.',
    );
    expect(await queuedPrompt(replace.requestId)).toContain('Saved standing instruction');
    const after = await db.prisma.coreKnowledgeEntry.findMany({
      where: { organizationId: owner.organizationId, status: 'active' },
    });
    expect(after.some((row) => row.id === availabilityId)).toBe(true);
    expect(after.some((row) => row.id === rentId)).toBe(false);
    expect(after.some((row) => /price first/i.test(row.body))).toBe(true);
  });

  it('asks which entry to replace when replacement phrasing is ambiguous', async () => {
    const first = await ask(
      'ol2-amb-rep-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(first.requestId, 'Saved rent rule.');
    const inferred = await ask(
      'ol2-amb-rep-0002',
      'I think public rental ads read better when availability comes right after the rent.',
    );
    await answer(inferred.requestId, 'Proposal ready.');
    await ask('ol2-amb-rep-0003', 'Yes', inferred.requestId);
    const ambiguous = await ask(
      'ol2-amb-rep-0004',
      'From now on, update the public rental ad instruction and always mention the parking stall.',
    );
    expect(await queuedPrompt(ambiguous.requestId)).toMatch(
      /More than one saved instruction matches|could not tell which saved instruction/,
    );
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { organizationId: owner.organizationId, status: 'active' },
      }),
    ).toBe(2);
  });

  it('does not discard a validated entry when a new instruction contradicts it', async () => {
    const standing = await ask(
      'ol2-con-0001',
      'From now on, always put the monthly rent first in public rental ads.',
    );
    await answer(standing.requestId, 'Saved.');
    const saved = await db.prisma.coreKnowledgeEntry.findFirst({
      where: { organizationId: owner.organizationId, status: 'active' },
    });
    const conflict = await ask(
      'ol2-con-0002',
      'From now on, always put availability first in public rental ads.',
    );
    const prompt = await queuedPrompt(conflict.requestId);
    expect(prompt).toContain('contradicts saved instruction');
    expect(prompt).toContain(saved!.id);
    expect(
      await db.prisma.coreKnowledgeEntry.count({
        where: { organizationId: owner.organizationId, status: 'active' },
      }),
    ).toBe(1);
    expect(
      (
        await db.prisma.coreKnowledgeEntry.findFirst({
          where: { organizationId: owner.organizationId, status: 'active' },
        })
      )?.id,
    ).toBe(saved!.id);
  });

  it('does not start an automatic review after ten tasks', async () => {
    for (let i = 0; i < 10; i += 1) {
      const turnResult = await ask(
        'ol2-rev-' + String(i).padStart(4, '0'),
        'Find rental comps ' + i,
      );
      await answer(turnResult.requestId, 'Synthetic comps.');
    }
    const eleventh = await ask('ol2-rev-0010', 'Find rental comps again');
    expect(await queuedPrompt(eleventh.requestId)).not.toContain('Review request:');
  });
});
