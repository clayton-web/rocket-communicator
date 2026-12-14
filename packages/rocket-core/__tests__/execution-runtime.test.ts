import { describe, expect, it } from 'vitest';
import { unusualSpendNotices, type AnomalySettings } from '../src/anomaly.js';
import { ACTION_BACKSTOP, ACTIVE_EXECUTION_BACKSTOP_MS } from '../src/execution.js';
import { NANO_PER_USD, priceGpt62Sol, priceUsage } from '../src/pricing.js';
import type { ProgressSignals } from '../src/progress.js';
import { parseDurableSpendRow } from '../src/spend-query.js';
import {
  parseSpendLimits,
  SPEND_LIMITS_OFF,
  withinSpendLimits,
  MAX_AI_STEPS,
} from '../src/spend.js';
import {
  ACTIVE_BACKSTOP_MS,
  DEFAULT_EXECUTION_SLOTS,
  GUEST_SUBUID_COUNT,
  LIVENESS_INTERVAL_MS,
  LIVENESS_STALE_MS,
  PHONE_OFFLINE,
  PHONE_PROGRESS,
  PHONE_UNKNOWN,
  PROVIDER_BILLING_LIMIT,
  SLOT_UID_SPAN,
  createEvidenceConsequentialPort,
  createExecutionCoordinator,
  createMemoryConsequentialPort,
  parseSlotCount,
  subordinateUidBlock,
  type ScriptedTurn,
} from '../src/runtime.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const stable: ProgressSignals = {
  url: 'https://public.example/page',
  domText: 'same',
  networkResponseIds: [],
  extractedData: null,
  statedSubGoal: 'look',
  pendingNetwork: false,
  loadingIndicator: false,
  explicitWait: false,
};

function turn(
  index: number,
  extra: Partial<ScriptedTurn> = {},
  signals: Partial<ProgressSignals> = {},
): ScriptedTurn {
  return {
    action: { type: 'click', target: '#next', arguments: String(index) },
    signals: {
      ...stable,
      url: `https://public.example/p/${index}`,
      domText: `text-${index}`,
      networkResponseIds: [`net-${index}`],
      extractedData: `row-${index}`,
      statedSubGoal: `goal-${index}`,
      ...signals,
    },
    ...extra,
  };
}

function sameClick(subGoal: string): ScriptedTurn {
  return {
    action: { type: 'click', target: '#go', arguments: '' },
    signals: { ...stable, statedSubGoal: subGoal },
  };
}

describe('execution slots', () => {
  it('defaults to 2 slots and accepts only 1, 2, or 3', () => {
    expect(parseSlotCount(undefined).ok && parseSlotCount(undefined)).toMatchObject({ slots: 2 });
    expect(parseSlotCount('').ok && parseSlotCount('')).toMatchObject({
      slots: DEFAULT_EXECUTION_SLOTS,
    });
    expect(parseSlotCount('1')).toEqual({ ok: true, slots: 1 });
    expect(parseSlotCount('3')).toEqual({ ok: true, slots: 3 });
    expect(parseSlotCount('0')).toEqual({ ok: false, reason: 'slot_count' });
    expect(parseSlotCount('4')).toEqual({ ok: false, reason: 'slot_count' });
    expect(createExecutionCoordinator().slotCount).toBe(2);
    expect(createExecutionCoordinator().permanentSubAgents()).toEqual([]);
    expect(() => createExecutionCoordinator({ slots: 4 as 1 })).toThrow(/slot count/);
  });

  it('gives each slot its own uid block, and each task a fresh profile and run directory', () => {
    const blocks = [0, 1, 2].map((slot) => subordinateUidBlock(slot, 100_000, GUEST_SUBUID_COUNT));
    expect(blocks.map((block) => block.count)).toEqual([
      SLOT_UID_SPAN,
      SLOT_UID_SPAN,
      SLOT_UID_SPAN,
    ]);
    const covered = blocks.flatMap((block) =>
      Array.from({ length: block.count }, (_, offset) => block.hostStart + offset),
    );
    expect(new Set(covered).size).toBe(covered.length);
    expect(Math.min(...covered)).toBeGreaterThanOrEqual(100_000);
    expect(Math.max(...covered)).toBeLessThan(100_000 + GUEST_SUBUID_COUNT);
    expect(() => subordinateUidBlock(1, 100_000, 16)).toThrow(/64/);

    const worker = createExecutionCoordinator({ slots: 1, root: '/rocket/exec' });
    worker.submit({ id: 'first', capability: 'R2', turns: [turn(1)] });
    worker.run(0);
    worker.submit({ id: 'second', capability: 'R2', turns: [turn(2)] });
    worker.run(10);
    const first = worker.task('first');
    const second = worker.task('second');
    expect(first?.profileDir).toBe('/rocket/exec/slot-0/task-first/profile');
    expect(first?.runDir).toBe('/rocket/exec/slot-0/task-first/run');
    expect(second?.profileDir).toBe('/rocket/exec/slot-0/task-second/profile');
    expect(second?.profileDir).not.toBe(first?.profileDir);
    expect(first?.uid).toEqual(second?.uid);
    expect(worker.slots()[0]?.taskId).toBeNull();
    expect(worker.slots()[0]?.profileDir).toBeNull();
    expect(worker.permanentSubAgents()).toEqual([]);
    expect(
      createExecutionCoordinator().submit({
        id: 'a'.repeat(64),
        capability: 'R1',
        turns: [turn(1)],
      }).ok,
    ).toBe(true);
    expect(
      createExecutionCoordinator().submit({
        id: 'b'.repeat(65),
        capability: 'R1',
        turns: [turn(1)],
      }),
    ).toEqual({ ok: false, reason: 'task' });
  });

  it('cancels one task and leaves the other slot running', () => {
    const worker = createExecutionCoordinator({ slots: 2 });
    worker.submit({ id: 'a', capability: 'R2', turns: [turn(1), turn(2), turn(3)] });
    worker.submit({ id: 'b', capability: 'R2', turns: [turn(4), turn(5), turn(6)] });
    worker.step(0);
    expect(worker.task('a')?.cursor).toBe(1);
    expect(worker.task('b')?.cursor).toBe(1);
    expect(worker.cancel('a')).toEqual({ ok: true, status: 'cancelled' });
    worker.step(1);
    expect(worker.task('a')).toMatchObject({ status: 'cancelled', cursor: 1 });
    expect(worker.task('b')).toMatchObject({ status: 'running', cursor: 2 });
  });

  it('serializes the same consequential key and refuses an unresolved duplicate', () => {
    const worker = createExecutionCoordinator({ slots: 2 });
    worker.submit({
      id: 'holder',
      capability: 'C1',
      turns: [
        turn(1, { consequential: { key: 'reply-1', outcome: 'dispatched' } }),
        turn(2, { consequential: { key: 'reply-1', outcome: 'completed_verified' } }),
      ],
    });
    worker.submit({
      id: 'waiter',
      capability: 'C1',
      turns: [turn(3, { consequential: { key: 'reply-1', outcome: 'completed_verified' } })],
    });
    worker.step(0);
    expect(worker.dispatches()).toEqual([{ taskId: 'holder', key: 'reply-1' }]);
    expect(worker.task('waiter')?.cursor).toBe(0);
    worker.step(1);
    expect(worker.dispatches().map((note) => note.taskId)).toEqual(['holder']);
    expect(worker.task('waiter')).toMatchObject({
      status: 'failed',
      stopReason: 'already_completed',
    });

    const port = createMemoryConsequentialPort();
    port.recordDispatch('reply-1');
    port.recordUnconfirmed('reply-1');
    const blocked = createExecutionCoordinator({ slots: 1, consequential: port });
    blocked.submit({
      id: 'again',
      capability: 'C1',
      turns: [turn(4, { consequential: { key: 'reply-1' } })],
    });
    blocked.run(0);
    expect(blocked.task('again')).toMatchObject({ status: 'failed', stopReason: 'uncertain_open' });
    expect(blocked.dispatches()).toEqual([]);
    expect(port.lookup('reply-1')).toBe('outcome_uncertain');
  });

  it('blocks a dispatched key that has no live holder', () => {
    const usage = {
      inputTokens: 10,
      cachedInputTokens: 0,
      outputTokens: 1,
      source: 'provider' as const,
    };
    const port = createMemoryConsequentialPort();
    const abandoned = createExecutionCoordinator({
      slots: 1,
      consequential: port,
      limits: SPEND_LIMITS_OFF,
    });
    abandoned.submit({
      id: 'a',
      capability: 'C1',
      turns: [turn(1, { consequential: { key: 'K' }, holdOutstanding: true, usage })],
    });
    abandoned.step(0);
    expect(port.lookup('K')).toBe('dispatched');

    const fresh = createExecutionCoordinator({ slots: 1, consequential: port });
    fresh.submit({
      id: 'b',
      capability: 'C1',
      turns: [turn(2, { consequential: { key: 'K', outcome: 'completed_verified' } })],
    });
    fresh.run(0);
    expect(fresh.task('b')).toMatchObject({
      status: 'failed',
      stopReason: 'dispatched_unresolved',
    });
    expect(fresh.dispatches()).toEqual([]);
    expect(port.lookup('K')).toBe('dispatched');

    const worker = createExecutionCoordinator({
      slots: 2,
      consequential: port,
      limits: SPEND_LIMITS_OFF,
    });
    worker.submit({
      id: 'job',
      capability: 'C1',
      turns: [
        turn(3, { consequential: { key: 'restart-key' }, holdOutstanding: true, usage }),
        turn(4, { consequential: { key: 'restart-key', outcome: 'completed_verified' } }),
      ],
    });
    worker.step(0);
    const committed = worker.countedNano();
    worker.step(LIVENESS_STALE_MS + 1);
    expect(worker.task('job')).toMatchObject({ status: 'interrupted', stopReason: 'host_lost' });
    expect(port.lookup('restart-key')).toBe('dispatched');
    expect(worker.ledger().find((row) => row.taskId === 'job')?.state).toBe('uncertain');
    expect(worker.countedNano()).toBe(committed);
    expect(worker.restart('job')).toEqual({ ok: true, taskId: 'job~restart' });
    worker.step(LIVENESS_STALE_MS + 1);
    expect(worker.task('job~restart')).toMatchObject({
      status: 'failed',
      stopReason: 'dispatched_unresolved',
    });
    expect(port.lookup('restart-key')).toBe('dispatched');
  });

  it('releases a hold on cancel and stop so a peer does not wait forever', () => {
    const usage = {
      inputTokens: 10,
      cachedInputTokens: 0,
      outputTokens: 1,
      source: 'provider' as const,
    };
    const port = createMemoryConsequentialPort();
    const worker = createExecutionCoordinator({
      slots: 2,
      consequential: port,
      limits: SPEND_LIMITS_OFF,
    });
    worker.submit({
      id: 'holder',
      capability: 'C1',
      turns: [turn(1, { consequential: { key: 'shared' }, holdOutstanding: true, usage }), turn(2)],
    });
    worker.submit({
      id: 'peer',
      capability: 'C1',
      turns: [turn(3, { consequential: { key: 'shared', outcome: 'completed_verified' } })],
    });
    worker.step(0);
    const committed = worker.countedNano();
    expect(worker.task('peer')?.cursor).toBe(0);
    worker.cancel('holder');
    expect(port.lookup('shared')).toBe('dispatched');
    expect(worker.ledger().find((row) => row.taskId === 'holder')?.state).toBe('uncertain');
    expect(worker.countedNano()).toBe(committed);
    worker.step(1);
    expect(worker.task('peer')).toMatchObject({
      status: 'failed',
      stopReason: 'dispatched_unresolved',
    });
    expect(worker.slots().every((slot) => slot.taskId === null)).toBe(true);

    const stopped = createExecutionCoordinator({
      slots: 1,
      consequential: port,
      limits: SPEND_LIMITS_OFF,
    });
    stopped.submit({
      id: 'open',
      capability: 'C2',
      turns: [turn(4, { consequential: { key: 'form' }, holdOutstanding: true, usage }), turn(5)],
    });
    stopped.step(0);
    stopped.stopEverything(10);
    expect(stopped.task('open')?.status).toBe('cancelled');
    expect(port.lookup('form')).toBe('dispatched');
    expect(stopped.ledger().find((row) => row.taskId === 'open')?.state).toBe('uncertain');
  });

  it('keeps dispatched, verified, and uncertain outcomes through cancel and stop', () => {
    const port = createMemoryConsequentialPort();
    const worker = createExecutionCoordinator({ slots: 2, consequential: port });
    worker.submit({
      id: 'sent',
      capability: 'C1',
      turns: [turn(1, { consequential: { key: 'sent-mail' } }), turn(2)],
    });
    worker.submit({
      id: 'done',
      capability: 'C2',
      turns: [turn(3, { consequential: { key: 'form-1', outcome: 'completed_verified' } })],
    });
    worker.step(0);
    expect(port.lookup('sent-mail')).toBe('dispatched');
    expect(port.lookup('form-1')).toBe('completed_verified');
    worker.cancel('sent');
    expect(port.lookup('sent-mail')).toBe('dispatched');
    expect(worker.task('done')?.status).toBe('completed');
    port.recordDispatch('open-question');
    port.recordUnconfirmed('open-question');
    worker.stopEverything(5);
    expect(port.lookup('sent-mail')).toBe('dispatched');
    expect(port.lookup('form-1')).toBe('completed_verified');
    expect(port.lookup('open-question')).toBe('outcome_uncertain');
    expect(worker.task('sent')?.status).toBe('cancelled');
    expect(worker.phone(5).phone).toBe(PHONE_OFFLINE);
    expect(worker.phone(5 + 86_400_000).phone).toBe(PHONE_OFFLINE);
  });

  it('interruptAll keeps the emergency-stop preservation but records no stop', () => {
    const port = createMemoryConsequentialPort();
    const worker = createExecutionCoordinator({ slots: 1, consequential: port });
    worker.submit({
      id: 'sent',
      capability: 'C1',
      turns: [turn(1, { consequential: { key: 'sent-mail' } }), turn(2)],
    });
    worker.step(0);
    port.recordDispatch('open-question');
    port.recordUnconfirmed('open-question');
    expect(worker.interruptAll(5).cancelled).toEqual(['sent']);
    expect(worker.task('sent')).toMatchObject({ status: 'cancelled', stopReason: 'shutdown' });
    expect(port.lookup('sent-mail')).toBe('dispatched');
    expect(port.lookup('open-question')).toBe('outcome_uncertain');
    expect(worker.liveness().every((row) => row.gracefulStopAtMs === null)).toBe(true);
    expect(worker.submit({ id: 'next', capability: 'C1', turns: [turn(3)] }).ok).toBe(true);
  });
});

describe('runaway backstops', () => {
  it('stops at 150 actions and lets the other slot finish', () => {
    const worker = createExecutionCoordinator({ slots: 2 });
    worker.submit({
      id: 'long',
      capability: 'R2',
      turns: Array.from({ length: ACTION_BACKSTOP + 1 }, (_, index) => turn(index)),
    });
    worker.submit({ id: 'short', capability: 'R1', turns: [turn(0)] });
    worker.run(0);
    expect(worker.task('long')).toMatchObject({
      status: 'failed',
      stopReason: 'action_backstop',
      actions: ACTION_BACKSTOP,
      cursor: ACTION_BACKSTOP,
    });
    expect(worker.task('short')?.status).toBe('completed');
    expect(MAX_AI_STEPS).toBe(ACTION_BACKSTOP);
  });

  it('stops after 30 minutes of active execution and excludes approval wait', () => {
    const worker = createExecutionCoordinator({ slots: 2 });
    worker.submit({
      id: 'slow',
      capability: 'R2',
      turns: [
        turn(1, { activeMs: 29 * MINUTE }),
        { action: null, signals: turn(2).signals, approval: true },
        turn(3, { activeMs: 2 * MINUTE }),
      ],
    });
    worker.submit({ id: 'peer', capability: 'R1', turns: [turn(4, { activeMs: 1 })] });
    worker.step(1_000);
    expect(worker.task('slow')).toMatchObject({ status: 'running', activeMs: 29 * MINUTE });
    worker.step(1_000);
    expect(worker.task('slow')?.status).toBe('awaiting_approval');
    expect(worker.approve('slow', 1_000 + 2 * HOUR)).toEqual({ ok: true });
    expect(worker.task('slow')).toMatchObject({
      status: 'running',
      activeMs: 29 * MINUTE,
      excludedApprovalMs: 2 * HOUR,
    });
    worker.step(1_000);
    expect(worker.task('slow')).toMatchObject({
      status: 'failed',
      stopReason: 'active_duration',
      activeMs: 31 * MINUTE,
    });
    expect(worker.task('peer')?.status).toBe('completed');
    expect(ACTIVE_BACKSTOP_MS).toBe(ACTIVE_EXECUTION_BACKSTOP_MS);
  });
});

describe('no-progress detection', () => {
  it('does not stop a slow page or a background-processing page', () => {
    const slowSignals: ProgressSignals = {
      ...stable,
      loadingIndicator: true,
      pendingNetwork: true,
    };
    const background: ProgressSignals = { ...stable, pendingNetwork: true };
    const worker = createExecutionCoordinator({ slots: 2 });
    worker.submit({
      id: 'slow',
      capability: 'R2',
      baseline: slowSignals,
      turns: Array.from({ length: 12 }, () => ({
        action: { type: 'click', target: '#wait', arguments: '' },
        signals: { ...slowSignals, statedSubGoal: 'still-loading' },
      })),
    });
    worker.submit({
      id: 'background',
      capability: 'R2',
      baseline: background,
      turns: Array.from({ length: 12 }, (_, index) => ({
        action: null,
        signals: { ...background, statedSubGoal: `processing-${index}` },
      })),
    });
    worker.run(0);
    expect(worker.task('slow')).toMatchObject({
      status: 'completed',
      actions: 12,
      stopReason: null,
    });
    expect(worker.task('background')).toMatchObject({ status: 'completed', stopReason: null });
  });

  it('stops a click loop, and a sub-goal change alone is not progress', () => {
    const loop = createExecutionCoordinator({ slots: 1 });
    loop.submit({
      id: 'clicks',
      capability: 'R2',
      baseline: stable,
      turns: [sameClick('one'), sameClick('two'), sameClick('three'), sameClick('four')],
    });
    loop.run(0);
    expect(loop.task('clicks')).toMatchObject({
      status: 'failed',
      stopReason: 'repeated_action',
      actions: 3,
    });

    const freshIds = createExecutionCoordinator({ slots: 1 });
    freshIds.submit({
      id: 'ids',
      capability: 'R2',
      baseline: stable,
      turns: [0, 1, 2, 3].map((index) => ({
        action: { type: 'click', target: '#go', arguments: '' },
        signals: { ...stable, networkResponseIds: [`resp-${index}`] },
      })),
    });
    freshIds.run(0);
    expect(freshIds.task('ids')).toMatchObject({
      status: 'failed',
      stopReason: 'repeated_action',
      actions: 3,
    });

    const toggled = createExecutionCoordinator({ slots: 1 });
    toggled.submit({
      id: 'toggle',
      capability: 'R2',
      baseline: stable,
      turns: ['A', 'B', 'A', 'B', 'A'].map((domText) => ({
        action: { type: 'click', target: '#go', arguments: '' },
        signals: { ...stable, domText },
      })),
    });
    toggled.run(0);
    expect(toggled.task('toggle')).toMatchObject({
      status: 'failed',
      stopReason: 'repeated_action',
    });

    const pages = createExecutionCoordinator({ slots: 1 });
    pages.submit({
      id: 'next',
      capability: 'R2',
      baseline: stable,
      turns: [1, 2, 3, 4, 5].map((index) => ({
        action: { type: 'click', target: '#next', arguments: '' },
        signals: {
          ...stable,
          url: `https://public.example/page/${index}`,
          domText: `page ${index}`,
          extractedData: `row ${index}`,
        },
      })),
    });
    pages.run(0);
    expect(pages.task('next')).toMatchObject({
      status: 'completed',
      stopReason: null,
      actions: 5,
    });

    const stuck = createExecutionCoordinator({ slots: 1 });
    stuck.submit({
      id: 'stuck',
      capability: 'R2',
      baseline: stable,
      turns: [0, 1, 2, 3].map(() => ({
        action: { type: 'click', target: '#go', arguments: '' },
        signals: { ...stable, pendingNetwork: true },
      })),
    });
    stuck.run(0);
    expect(stuck.task('stuck')).toMatchObject({
      status: 'failed',
      stopReason: 'repeated_action',
      actions: 3,
    });

    const drift = createExecutionCoordinator({ slots: 1 });
    const kinds = ['click', 'type', 'scroll', 'key', 'navigate', 'click', 'type', 'scroll'];
    drift.submit({
      id: 'drift',
      capability: 'R2',
      baseline: stable,
      turns: kinds.map((type, index) => ({
        action: { type, target: '#region', arguments: String(index) },
        signals: { ...stable, statedSubGoal: `subgoal-${index}` },
      })),
    });
    drift.run(0);
    expect(drift.task('drift')).toMatchObject({
      status: 'failed',
      stopReason: 'no_progress_steps',
      actions: 8,
    });
  });
});

describe('liveness and restart', () => {
  it('records liveness every 30 seconds and shows each phone state', () => {
    const worker = createExecutionCoordinator({ slots: 2, workerId: 'host-1' });
    expect(worker.phone(0)).toMatchObject({ state: 'unknown', phone: PHONE_UNKNOWN });
    expect(worker.pulse(0)).toBe(true);
    expect(worker.pulse(LIVENESS_INTERVAL_MS - 1)).toBe(false);
    expect(worker.pulse(LIVENESS_INTERVAL_MS)).toBe(true);
    expect(worker.liveness()).toHaveLength(2);
    expect(worker.phone(LIVENESS_INTERVAL_MS)).toMatchObject({ state: 'idle', phone: null });
    expect(worker.phone(LIVENESS_INTERVAL_MS + LIVENESS_STALE_MS)).toMatchObject({
      state: 'idle',
      phone: null,
    });
    expect(worker.phone(LIVENESS_INTERVAL_MS + LIVENESS_STALE_MS + 1).phone).toBe(PHONE_UNKNOWN);

    const running = createExecutionCoordinator({ slots: 2 });
    running.submit({ id: 'job', capability: 'R2', turns: [turn(1), turn(2)] });
    running.step(0);
    expect(running.phone(0)).toMatchObject({
      state: 'running',
      phone: PHONE_PROGRESS,
      taskId: 'job',
    });

    const waiting = createExecutionCoordinator({ slots: 2 });
    for (const id of ['w1', 'w2', 'w3']) {
      waiting.submit({
        id,
        capability: 'R2',
        turns: [{ action: null, signals: turn(1).signals, approval: true }, turn(2)],
      });
    }
    waiting.step(0);
    expect(waiting.phone(0)).toEqual({
      state: 'waiting',
      phone: 'Waiting — 2 tasks running',
      running: 2,
    });

    waiting.stopEverything(10);
    expect(waiting.phone(10_000).phone).toBe(PHONE_OFFLINE);
    expect(waiting.liveness().at(-1)?.gracefulStopAtMs).toBe(10);
  });

  it('marks a silent host interrupted and restarts only from an explicit tap', () => {
    const worker = createExecutionCoordinator({ slots: 1 });
    worker.submit({ id: 'job', capability: 'R2', turns: [turn(1), turn(2)] });
    worker.step(0);
    expect(worker.task('job')?.status).toBe('running');
    worker.step(LIVENESS_STALE_MS + 1);
    expect(worker.task('job')).toMatchObject({
      status: 'interrupted',
      stopReason: 'host_lost',
      cursor: 1,
    });
    worker.step(LIVENESS_STALE_MS + 2);
    expect(worker.task('job')).toMatchObject({ status: 'interrupted', cursor: 1 });
    expect(worker.restart('job')).toEqual({ ok: true, taskId: 'job~restart' });
    expect(worker.task('job')?.status).toBe('interrupted');
    worker.step(LIVENESS_STALE_MS + 2);
    const restarted = worker.task('job~restart');
    expect(restarted?.status).toBe('running');
    expect(restarted?.restartedFrom).toBe('job');
    expect(restarted?.cursor).toBe(1);
    expect(restarted?.profileDir).not.toBe(worker.task('job')?.profileDir);
    expect(worker.restart('job')).toEqual({ ok: false, reason: 'task' });
    expect(worker.permanentSubAgents()).toEqual([]);
  });

  it('does not treat a step after a graceful stop as host loss', () => {
    const worker = createExecutionCoordinator({ slots: 1 });
    worker.submit({ id: 'job', capability: 'R2', turns: [turn(1), turn(2), turn(3)] });
    worker.step(0);
    expect(worker.task('job')?.status).toBe('running');
    worker.stopEverything(10);
    expect(worker.task('job')).toMatchObject({
      status: 'cancelled',
      stopReason: 'stop_everything',
    });
    worker.step(LIVENESS_STALE_MS + 10_000);
    expect(worker.task('job')).toMatchObject({
      status: 'cancelled',
      stopReason: 'stop_everything',
    });
    const restored = createExecutionCoordinator({ slots: 1, gracefulStopAtMs: 10 });
    restored.submit({ id: 'later', capability: 'R2', turns: [turn(1)] });
    expect(restored.submit({ id: 'later', capability: 'R2', turns: [turn(1)] }).ok).toBe(false);
    restored.step(LIVENESS_STALE_MS + 10);
    expect(restored.task('later')).toBeNull();
    expect(restored.liveness().at(-1)?.gracefulStopAtMs).toBe(10);
  });
});

describe('accounting', () => {
  it('prices gpt-6.2-sol, including cached input and the 272K long-context rule', () => {
    const standard = priceGpt62Sol({
      inputTokens: 100_000,
      cachedInputTokens: 20_000,
      outputTokens: 5_000,
    });
    expect(standard.longContext).toBe(false);
    expect(standard.nano).toBe(80_000 * 2_000 + 20_000 * 100 + 5_000 * 10_000);
    expect(standard.pricingVersion).toContain('2026-12-10');
    expect(standard.pricingVersion).toContain('https://developers.openai.com/api/docs/pricing');
    expect(standard.pricingVersion).toContain(
      'https://developers.openai.com/api/docs/models/gpt-6.2-sol',
    );
    const atThreshold = priceGpt62Sol({
      inputTokens: 272_000,
      cachedInputTokens: 0,
      outputTokens: 0,
    });
    const over = priceGpt62Sol({ inputTokens: 272_001, cachedInputTokens: 0, outputTokens: 10 });
    expect(atThreshold.longContext).toBe(false);
    expect(atThreshold.nano).toBe(272_000 * 2_000);
    expect(over.longContext).toBe(true);
    expect(over.nano).toBe(272_001 * 4_000 + 10 * 15_000);
    expect(
      priceUsage('openai', 'gpt-6.2-sol', { inputTokens: 1, cachedInputTokens: 0, outputTokens: 0 })
        .provider,
    ).toBe('openai');
    expect(() =>
      priceUsage('other', 'gpt-6.2-sol', { inputTokens: 1, cachedInputTokens: 0, outputTokens: 0 }),
    ).toThrow(/unpriced/);
    expect(() =>
      priceGpt62Sol({ inputTokens: 1e308, cachedInputTokens: 0, outputTokens: 0 }),
    ).toThrow(/usage/);
  });

  it('refuses a provider and model that are not in the price table', () => {
    const worker = createExecutionCoordinator({ slots: 1, limits: SPEND_LIMITS_OFF });
    worker.submit({
      id: 'other',
      capability: 'R2',
      provider: 'other',
      model: 'gpt-6.2-sol',
      turns: [
        turn(1, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    worker.run(0);
    expect(worker.task('other')).toMatchObject({ status: 'failed', stopReason: 'unpriced' });
    expect(worker.ledger().some((row) => row.provider === 'openai' && row.taskId === 'other')).toBe(
      false,
    );
  });

  it('attributes every row to one task and keeps outstanding, settled, and uncertain', () => {
    const worker = createExecutionCoordinator({ slots: 3, limits: SPEND_LIMITS_OFF });
    const usage = {
      inputTokens: 1_000,
      cachedInputTokens: 100,
      outputTokens: 20,
      source: 'provider' as const,
    };
    worker.submit({ id: 't1', capability: 'R1', turns: [turn(1, { usage })] });
    worker.submit({
      id: 't2',
      capability: 'R2',
      turns: [turn(2, { usage: { ...usage, source: 'estimated' } })],
    });
    worker.submit({
      id: 't3',
      capability: 'R3',
      turns: [turn(3, { unknownOutcome: true })],
    });
    worker.run(Date.UTC(2026, 11, 10, 12));
    const rows = worker.ledger();
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((row) => row.taskId))).toEqual(new Set(['t1', 't2', 't3']));
    for (const row of rows) {
      expect(row.provider).toBe('openai');
      expect(row.model).toBe('gpt-6.2-sol');
      expect(row.capability.length).toBeGreaterThan(0);
      expect(row.slot).toBeGreaterThanOrEqual(0);
    }
    const actual = rows.find((row) => row.taskId === 't1');
    expect(actual).toMatchObject({
      state: 'settled',
      measurement: 'actual',
      inputTokens: 1_000,
      cachedInputTokens: 100,
      outputTokens: 20,
      costNano: priceGpt62Sol(usage).nano,
      pricingVersion: priceGpt62Sol(usage).pricingVersion,
    });
    expect(rows.find((row) => row.taskId === 't2')?.measurement).toBe('estimated');
    expect(rows.find((row) => row.taskId === 't3')?.state).toBe('uncertain');
    const perTask = rows.reduce((sum, row) => sum + row.costNano, 0);
    expect(perTask).toBe(worker.countedNano());
    expect(worker.transitions().map((item) => item.state)).toEqual([
      'outstanding',
      'settled',
      'outstanding',
      'settled',
      'outstanding',
      'uncertain',
    ]);

    const killed = createExecutionCoordinator({ slots: 1, limits: SPEND_LIMITS_OFF });
    killed.submit({
      id: 'open',
      capability: 'R2',
      reservationNano: 25_000_000,
      turns: [
        turn(1, {
          holdOutstanding: true,
          usage,
          consequential: { key: 'mail-9' },
        }),
      ],
    });
    killed.step(0);
    const before = killed.countedNano();
    expect(killed.ledger()[0]?.state).toBe('outstanding');
    killed.kill();
    expect(killed.ledger()[0]?.state).toBe('uncertain');
    expect(killed.countedNano()).toBe(before);
    expect(killed.ledger()).toHaveLength(1);
    expect(killed.task('open')?.status).toBe('interrupted');
    const reconciled = killed.reconcile('open', 1, usage);
    expect(reconciled).toEqual({ ok: true });
    expect(killed.ledger()).toHaveLength(1);
    expect(killed.ledger()[0]?.state).toBe('settled');
  });

  it('enforces a configured limit and leaves the default unset', () => {
    expect(parseSpendLimits({})).toEqual({
      ok: true,
      limits: { taskLimitUsd: null, monthLimitUsd: null },
    });
    expect(
      withinSpendLimits({
        taskUsd: 40,
        organizationMonthUsd: 400,
        globalMonthUsd: 400,
        reservationUsd: 20,
      }),
    ).toEqual({ ok: false, reason: 'malformed' });
    expect(withinSpendLimits(undefined)).toEqual({ ok: false, reason: 'malformed' });
    expect(
      withinSpendLimits({
        taskUsd: 0,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
        reservationUsd: 0,
        limits: null,
      }),
    ).toEqual({ ok: false, reason: 'malformed' });
    expect(Object.isFrozen(SPEND_LIMITS_OFF)).toBe(true);
    expect(
      withinSpendLimits({
        taskUsd: Number.NaN,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
        reservationUsd: 0,
        limits: SPEND_LIMITS_OFF,
      }),
    ).toEqual({ ok: false, reason: 'malformed' });
    expect(
      withinSpendLimits({
        taskUsd: 40,
        organizationMonthUsd: 400,
        globalMonthUsd: 400,
        reservationUsd: 20,
        limits: SPEND_LIMITS_OFF,
      }),
    ).toEqual({ ok: true });
    const configured = parseSpendLimits({ taskLimitUsd: '1', monthLimitUsd: '50' });
    expect(configured.ok).toBe(true);
    if (!configured.ok) return;
    expect(
      withinSpendLimits({
        taskUsd: 0.4,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
        reservationUsd: 0.7,
        limits: configured.limits,
      }),
    ).toEqual({ ok: false, reason: 'task' });
    const missingLimits = createExecutionCoordinator();
    missingLimits.submit({
      id: 'missing-limits',
      capability: 'R2',
      reservationNano: 20 * NANO_PER_USD,
      turns: [
        turn(1, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    missingLimits.run(0);
    expect(missingLimits.task('missing-limits')).toMatchObject({
      status: 'failed',
      stopReason: 'malformed',
    });

    const open = createExecutionCoordinator({ limits: SPEND_LIMITS_OFF });
    open.submit({
      id: 'uncapped',
      capability: 'R2',
      reservationNano: 20 * NANO_PER_USD,
      turns: [
        turn(1, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    open.run(0);
    expect(open.task('uncapped')?.status).toBe('completed');
    expect(open.task('uncapped')?.providerCalls).toBe(1);

    const capped = createExecutionCoordinator({ limits: configured.limits });
    capped.submit({
      id: 'capped',
      capability: 'R2',
      reservationNano: 2 * NANO_PER_USD,
      turns: [
        turn(1, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    capped.run(0);
    expect(capped.task('capped')).toMatchObject({
      status: 'failed',
      stopReason: 'task',
      providerCalls: 0,
    });
    expect(capped.ledger()).toEqual([]);

    const cleared = parseSpendLimits({ taskLimitUsd: '', monthLimitUsd: '' });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    const again = createExecutionCoordinator({ limits: cleared.limits });
    again.submit({
      id: 'again',
      capability: 'R2',
      reservationNano: 2 * NANO_PER_USD,
      turns: [
        turn(1, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    again.run(0);
    expect(again.task('again')?.status).toBe('completed');

    const limits = { taskLimitUsd: null, monthLimitUsd: 0.01 };
    const dated = createExecutionCoordinator({ slots: 1, limits });
    const priced = {
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 100_000,
      source: 'provider' as const,
    };
    dated.submit({
      id: 'november',
      capability: 'R1',
      reservationNano: 1_000,
      turns: [turn(1, { usage: priced })],
    });
    dated.run(Date.UTC(2026, 10, 15, 12));
    expect(dated.task('november')?.status).toBe('completed');
    dated.submit({
      id: 'december',
      capability: 'R1',
      reservationNano: 1_000,
      turns: [
        turn(2, {
          usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 0, source: 'provider' },
        }),
      ],
    });
    const december = Date.UTC(2026, 11, 15, 12);
    dated.pulse(december);
    dated.run(december);
    expect(dated.task('december')?.status).toBe('completed');
  });

  it('answers spend questions with the same numbers as the SQL projection', () => {
    const now = Date.UTC(2026, 11, 10, 15);
    const worker = createExecutionCoordinator({ slots: 2, limits: SPEND_LIMITS_OFF });
    worker.submit({
      id: 'alpha',
      capability: 'R1',
      turns: [
        turn(1, {
          usage: {
            inputTokens: 2_000_000,
            cachedInputTokens: 0,
            outputTokens: 0,
            source: 'provider',
          },
        }),
      ],
    });
    worker.submit({
      id: 'beta',
      capability: 'R2',
      turns: [
        turn(2, {
          usage: {
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 100_000,
            source: 'provider',
          },
        }),
      ],
    });
    worker.run(now);
    expect(worker.answer({ kind: 'month' }, now).totalNano).toBe(
      priceGpt62Sol({ inputTokens: 2_000_000, cachedInputTokens: 0, outputTokens: 0 }).nano +
        priceGpt62Sol({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 100_000 }).nano,
    );
    expect(worker.answer({ kind: 'last_task' }, now).byKey).toEqual({
      beta: priceGpt62Sol({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 100_000 }).nano,
    });
  });

  it('notifies on unusual spend and never blocks the task', () => {
    const quiet: AnomalySettings = {
      capabilityMultiple: 3,
      capabilitySamples: 100,
      trailingMultiple: 3,
      trailingDays: 0,
      singleTaskUsd: 5,
    };
    const samples = Array.from({ length: 10 }, (_, index) => ({
      taskId: `sample-${index}`,
      capability: 'R2',
      costNano: 1_000,
      recordedAtMs: Date.UTC(2026, 11, 1, 12),
    }));
    expect(
      unusualSpendNotices(
        [
          ...samples.slice(0, 9),
          { taskId: 'early', capability: 'R2', costNano: 100_000, recordedAtMs: 1 },
        ],
        Date.UTC(2026, 11, 2),
      ).some((notice) => notice.rule === 'capability_median'),
    ).toBe(false);
    const medianNotices = unusualSpendNotices(
      [
        ...samples,
        {
          taskId: 'spike',
          capability: 'R2',
          costNano: 10_000,
          recordedAtMs: Date.UTC(2026, 11, 1, 18),
        },
      ],
      Date.UTC(2026, 11, 2),
      { ...quiet, capabilitySamples: 10, trailingDays: 0 },
    );
    expect(
      medianNotices.some(
        (notice) => notice.rule === 'capability_median' && notice.blocks === false,
      ),
    ).toBe(true);

    const day = 86_400_000;
    const today = Date.UTC(2026, 11, 10, 12);
    const history = Array.from({ length: 7 }, (_, index) => ({
      taskId: `day-${index}`,
      capability: 'R1',
      costNano: NANO_PER_USD,
      recordedAtMs: today - (7 - index) * day,
    }));
    expect(
      unusualSpendNotices(
        [
          ...history,
          { taskId: 'today-ok', capability: 'R1', costNano: 3 * NANO_PER_USD, recordedAtMs: today },
        ],
        today,
      ).some((notice) => notice.rule === 'trailing_daily'),
    ).toBe(false);
    expect(
      unusualSpendNotices(
        [
          ...history,
          {
            taskId: 'today-high',
            capability: 'R1',
            costNano: 4 * NANO_PER_USD,
            recordedAtMs: today,
          },
        ],
        today,
      ).some((notice) => notice.rule === 'trailing_daily' && notice.blocks === false),
    ).toBe(true);

    const worker = createExecutionCoordinator({
      slots: 1,
      anomaly: quiet,
      limits: SPEND_LIMITS_OFF,
    });
    worker.submit({
      id: 'pricey',
      capability: 'R2',
      turns: [
        turn(1, {
          usage: {
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 600_000,
            source: 'provider',
          },
        }),
      ],
    });
    worker.run(today);
    expect(worker.task('pricey')?.status).toBe('completed');
    expect(worker.notices()).toEqual([
      expect.objectContaining({ rule: 'single_task', taskId: 'pricey', blocks: false }),
    ]);
  });

  it('reports a provider billing refusal once and does not retry', () => {
    const worker = createExecutionCoordinator({ slots: 2, limits: SPEND_LIMITS_OFF });
    worker.submit({
      id: 'billed',
      capability: 'R2',
      turns: [
        turn(1, { billingRefusal: true }),
        turn(2, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    worker.submit({
      id: 'other',
      capability: 'R1',
      turns: [
        turn(3, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    worker.run(Date.UTC(2026, 11, 10, 12));
    expect(worker.task('billed')).toMatchObject({
      status: 'failed',
      stopReason: 'provider_billing_limit',
      providerCalls: 1,
      report: PROVIDER_BILLING_LIMIT,
      cursor: 1,
    });
    expect(worker.ledger().find((row) => row.taskId === 'billed')).toMatchObject({
      state: 'released',
      refusal: 'provider_billing_limit',
      costNano: 0,
    });
    expect(worker.countedNano()).toBe(
      worker.ledger().find((row) => row.taskId === 'other')?.costNano,
    );
    expect(worker.task('other')?.status).toBe('completed');
  });
});

describe('durable spend and operation ledger', () => {
  it('refuses a missing durable spend object and a missing limits object', () => {
    expect(parseDurableSpendRow(undefined)).toEqual({ ok: false, reason: 'malformed' });
    expect(parseDurableSpendRow({ task_usd: 1 })).toEqual({ ok: false, reason: 'malformed' });
    expect(
      parseDurableSpendRow({
        malformed_count: 1,
        task_usd: 0,
        organization_month_usd: 0,
        global_month_usd: 0,
      }),
    ).toEqual({
      ok: false,
      reason: 'malformed',
    });
    const worker = createExecutionCoordinator({
      slots: 1,
      spendSource: { read: () => null },
    });
    worker.submit({
      id: 'missing-row',
      capability: 'R1',
      turns: [
        turn(1, {
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    worker.run(0);
    expect(worker.task('missing-row')).toMatchObject({ status: 'failed', stopReason: 'malformed' });
  });

  it('blocks re-dispatch on the operation key, not the payload digest', () => {
    const operationKey = 'a'.repeat(64);
    const otherKey = 'b'.repeat(64);
    const now = 1_000;
    const port = createEvidenceConsequentialPort(
      [
        {
          operationKey,
          actionId: 'act-1',
          kind: 'gate_dispatch',
          digest: 'digest-a',
          recordedAtMs: now,
        },
        {
          operationKey,
          actionId: 'act-1',
          kind: 'prepared',
          digest: 'digest-b',
          recordedAtMs: now,
        },
        {
          operationKey: otherKey,
          actionId: 'act-2',
          kind: 'prepared',
          digest: 'digest-a',
          recordedAtMs: now,
        },
      ],
      now,
    );
    expect(port.lookup(operationKey)).toBe('dispatched');
    expect(port.lookup('digest-a')).toBeNull();
    const worker = createExecutionCoordinator({ slots: 1, consequential: port });
    worker.submit({
      id: 'again',
      capability: 'C1',
      turns: [turn(1, { consequential: { key: operationKey } })],
    });
    worker.step(0);
    expect(worker.task('again')).toMatchObject({
      status: 'failed',
      stopReason: 'dispatched_unresolved',
    });
    expect(port.preserve(operationKey, 'emergency_stop')).toBe('outcome_uncertain');
    expect(
      port.evidence().some((row) => row.operationKey === operationKey && row.kind === 'released'),
    ).toBe(false);
    expect(port.lookup(otherKey)).toBe('dispatched');
    expect(port.pending()[0]).toMatchObject({
      operationKey,
      control: 'emergency_stop',
      actions: [{ actionId: 'act-1', outcome: 'outcome_uncertain' }],
    });
  });

  it('R1 a released action does not clear a later approval of the same operation', () => {
    const key = 'c'.repeat(64);
    const now = 5_000;
    const port = createEvidenceConsequentialPort(
      [
        {
          operationKey: key,
          actionId: 'action-a',
          kind: 'prepared',
          digest: 'digest-a',
          recordedAtMs: now - 1_000,
        },
        {
          operationKey: key,
          actionId: 'action-a',
          kind: 'released',
          digest: 'digest-a',
          recordedAtMs: now - 500,
        },
        {
          operationKey: key,
          actionId: 'action-b',
          kind: 'prepared',
          digest: 'digest-b',
          recordedAtMs: now,
        },
        {
          operationKey: key,
          actionId: 'action-b',
          kind: 'approval',
          digest: 'digest-b',
          recordedAtMs: now,
        },
      ],
      now,
    );
    expect(port.lookup(key)).toBe('dispatched');
    const worker = createExecutionCoordinator({
      slots: 1,
      consequential: port,
      limits: SPEND_LIMITS_OFF,
    });
    worker.submit({
      id: 'second',
      capability: 'C1',
      turns: [turn(1, { consequential: { key } })],
    });
    worker.step(0);
    expect(worker.task('second')).toMatchObject({
      status: 'failed',
      stopReason: 'dispatched_unresolved',
    });
  });

  it('R2 stop preserves every gate action and does not stop on the released predecessor', () => {
    const key = 'd'.repeat(64);
    const port = createEvidenceConsequentialPort(
      [
        {
          operationKey: key,
          actionId: 'action-a',
          kind: 'prepared',
          digest: 'digest-a',
          recordedAtMs: 1,
        },
        {
          operationKey: key,
          actionId: 'action-a',
          kind: 'released',
          digest: 'digest-a',
          recordedAtMs: 2,
        },
        {
          operationKey: key,
          actionId: 'action-b',
          kind: 'prepared',
          digest: 'digest-b',
          recordedAtMs: 3,
        },
        {
          operationKey: key,
          actionId: 'action-b',
          kind: 'gate_dispatch',
          digest: 'digest-b',
          recordedAtMs: 4,
        },
      ],
      10,
    );
    expect(port.preserve(key, 'emergency_stop')).toBe('outcome_uncertain');
    expect(port.pending()[0]?.actions).toEqual([
      { actionId: 'action-b', outcome: 'outcome_uncertain' },
    ]);
    expect(
      port
        .evidence()
        .filter((row) => row.kind === 'released')
        .map((row) => row.actionId),
    ).toEqual(['action-a']);
    expect(port.lookup(key)).toBe('outcome_uncertain');
  });

  it('calls preserve on cancel and emergency stop and does not release a stored dispatch', () => {
    const port = createEvidenceConsequentialPort([], 0);
    const worker = createExecutionCoordinator({
      slots: 1,
      consequential: port,
      limits: SPEND_LIMITS_OFF,
    });
    worker.submit({
      id: 'held',
      capability: 'C1',
      turns: [turn(1, { consequential: { key: 'form' }, holdOutstanding: true }), turn(2)],
    });
    worker.step(0);
    worker.stopEverything(10);
    expect(port.lookup('form')).toBe('dispatched');
    expect(port.pending()).toEqual([
      expect.objectContaining({ operationKey: 'form', control: 'emergency_stop', actions: [] }),
    ]);
    const cancelled = createEvidenceConsequentialPort([], 0);
    const other = createExecutionCoordinator({ slots: 1, consequential: cancelled });
    other.submit({
      id: 'live',
      capability: 'C1',
      turns: [turn(1, { consequential: { key: 'mail' } }), turn(2)],
    });
    other.step(0);
    other.cancel('live');
    expect(cancelled.pending()).toEqual([
      expect.objectContaining({ operationKey: 'mail', control: 'cancel', actions: [] }),
    ]);
    expect(cancelled.lookup('mail')).toBe('dispatched');
  });
});
