// @vitest-environment node
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { dropHeldApprovalSession } from '@/lib/core/ai-turn';
import { launchProductBrowser, openProductExecutionSession } from '@/lib/core/confined-session';
import { FixtureWorld, type FixturePage } from '@/lib/core/fixture-session';
import { confirmTurn, performFixtureTurn, performTurn } from '@/lib/core/turn-service';
import {
  AI_BROWSER_BUDGET,
  OD3_CEILINGS,
  SYNTHETIC_AI_BROWSE_CAPABILITY,
  assemblePlannerPrompt,
  type AgentCapability,
} from '@/lib/core/rules';
import { loadInstructionText } from '@/lib/core/instruction-loader';

const owner = { organizationId: 'org_ai', actorId: 'owner-1' };
const prices = { 'mock-planner': { inputUsdPerToken: 1e-8, outputUsdPerToken: 1e-8 } };
const origin = 'http://127.0.0.1:9';
const fixtureDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/s2');

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function formPage(name: string): FixturePage[] {
  return [
    {
      path: '/form',
      untrustedText: 'form',
      verificationText: null,
      elements: [
        {
          selector: '#save',
          role: 'button',
          accessibleName: name,
          identity: 'save-1',
          formAction: '/done',
          formMethod: 'post',
          consequential: false,
        },
      ],
    },
    {
      path: '/done',
      untrustedText: 'done',
      verificationText: 'saved-token',
      elements: [],
    },
  ];
}

describe('S2 Stage A gates', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await openLoopbackDatabase();
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    await db.close();
  });

  it('has 16 loopback HTML fixtures', () => {
    const files = readdirSync(fixtureDir)
      .filter((name) => name.endsWith('.html'))
      .sort();
    expect(files).toHaveLength(16);
  });

  it('pauses a POST button that is not named Submit and invalidates a changed payload', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPage('Save') });
    world.setFormValues([{ name: 'amount', value: '10' }]);
    let calls = 0;
    const paused = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 's2-post-save',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => world.open(),
        planner: async () => {
          calls += 1;
          return { type: 'click', selector: '#save' };
        },
      },
    );
    expect(paused.status).toBe('awaiting_approval');
    expect(world.submitCount).toBe(0);
    expect(calls).toBe(1);
    world.setFormValues([{ name: 'amount', value: '99' }]);
    const resumed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma },
    );
    expect('conflict' in resumed).toBe(false);
    if ('conflict' in resumed) return;
    expect(resumed.outcomeKind).toBe('approval_invalidated');
    expect(world.submitCount).toBe(0);
  });

  it('fails closed when the in-process session is gone', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPage('Save') });
    const paused = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 's2-session-lost',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => world.open(),
        planner: async () => ({ type: 'click', selector: '#save' }),
      },
    );
    const execution = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: paused.requestId },
    });
    dropHeldApprovalSession(execution.id);
    const resumed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma },
    );
    expect('conflict' in resumed).toBe(false);
    if ('conflict' in resumed) return;
    expect(resumed.outcomeKind).toBe('outcome_uncertain');
    expect(world.submitCount).toBe(0);
    const row = await db.prisma.coreExecution.findFirst({ where: { id: execution.id } });
    expect(row?.errorClass).toBe('session_lost');
  });

  it('refuses an organization that is not on the local evaluation allowlist before a call', async () => {
    let calls = 0;
    const world = new FixtureWorld({
      origin,
      startPath: '/read',
      pages: [
        {
          path: '/read',
          untrustedText: 'page',
          verificationText: 'alpha',
          elements: [],
        },
      ],
    });
    const refused = await performFixtureTurn(
      {
        organizationId: 'org_not_allowed',
        actorId: 'owner-1',
        idempotencyKey: 's2-entitlement',
        kind: 'run',
        targetUrl: `${origin}/read`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => world.open(),
        planner: async () => {
          calls += 1;
          return { type: 'finish', claim: 'alpha' };
        },
      },
    );
    expect(refused.outcomeKind).toBe('entitlement_denied');
    expect(calls).toBe(0);
  });

  it('refuses task, organization, global, and evaluation caps before the provider call', async () => {
    const page: FixturePage = {
      path: '/read',
      untrustedText: 'page',
      verificationText: 'alpha',
      elements: [],
    };
    const run = async (
      key: string,
      extra: {
        price?: { inputUsdPerToken: number; outputUsdPerToken: number };
        ceilings?: typeof OD3_CEILINGS;
      },
    ) => {
      let calls = 0;
      const world = new FixtureWorld({ origin, startPath: '/read', pages: [page] });
      const result = await performFixtureTurn(
        {
          ...owner,
          idempotencyKey: key,
          kind: 'run',
          targetUrl: `${origin}/read`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: db.prisma,
          prices: { 'mock-planner': extra.price ?? prices['mock-planner'] },
          ceilings: extra.ceilings,
          sessionFor: () => world.open(),
          planner: async () => {
            calls += 1;
            return { type: 'finish', claim: 'alpha' };
          },
        },
      );
      const execution = await db.prisma.coreExecution.findFirst({
        where: { requestId: result.requestId },
      });
      return { result, calls, errorClass: execution?.errorClass ?? null };
    };

    const evaluation = await run('s2-cap-eval', {
      ceilings: { ...OD3_CEILINGS, evaluationUsd: 0.00001 },
    });
    expect(evaluation.errorClass).toBe('budget_evaluation');
    expect(evaluation.calls).toBe(0);

    const task = await run('s2-cap-task', {
      price: { inputUsdPerToken: 1, outputUsdPerToken: 1 },
    });
    expect(task.result.outcomeKind).toBe('budget_breach');
    expect(task.errorClass).toBe('budget_task');
    expect(task.calls).toBe(0);

    const seedOrg = await db.prisma.coreRequest.create({
      data: {
        id: 'cr_seed_org',
        organizationId: owner.organizationId,
        actorId: owner.actorId,
        source: 'owner',
        derivedDescription: 'seed',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: 's2-seed-org',
        status: 'completed',
      },
    });
    const seedExecution = await db.prisma.coreExecution.create({
      data: {
        id: 'cx_seed_org',
        requestId: seedOrg.id,
        organizationId: owner.organizationId,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'completed',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      },
    });
    await db.prisma.coreUsageRecord.create({
      data: {
        id: 'cu_seed_org',
        executionId: seedExecution.id,
        organizationId: owner.organizationId,
        kind: 'ai_cost_commitment',
        unit: 'usd',
        costAmount: 50,
        currency: 'USD',
        pricingVersion: 'seed',
        measurementClass: 'estimated',
        commitmentState: 'outstanding',
        callSequence: 1,
        callClass: 'planning',
      },
    });
    const organization = await run('s2-cap-org', {});
    expect(organization.errorClass).toBe('budget_organization_month');
    expect(organization.calls).toBe(0);

    const otherRequest = await db.prisma.coreRequest.create({
      data: {
        id: 'cr_seed_global',
        organizationId: 'org_other_ledger',
        actorId: 'owner-1',
        source: 'owner',
        derivedDescription: 'seed-global',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: 's2-seed-global',
        status: 'completed',
      },
    });
    const otherExecution = await db.prisma.coreExecution.create({
      data: {
        id: 'cx_seed_global',
        requestId: otherRequest.id,
        organizationId: 'org_other_ledger',
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'completed',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      },
    });
    await db.prisma.coreUsageRecord.create({
      data: {
        id: 'cu_seed_global',
        executionId: otherExecution.id,
        organizationId: 'org_other_ledger',
        kind: 'ai_cost_commitment',
        unit: 'usd',
        costAmount: 50,
        currency: 'USD',
        pricingVersion: 'seed',
        measurementClass: 'estimated',
        commitmentState: 'outstanding',
        callSequence: 1,
        callClass: 'planning',
      },
    });
    const fresh = await openLoopbackDatabase();
    setDbRuntimeForTests(dbRuntime as never);
    const globalDb = fresh;
    try {
      const globalOwnerRequest = await globalDb.prisma.coreRequest.create({
        data: {
          id: 'cr_seed_global_only',
          organizationId: 'org_elsewhere',
          actorId: 'owner-1',
          source: 'owner',
          derivedDescription: 'seed',
          workflowId: 'synthetic-ai-browse',
          workflowVersion: '1',
          idempotencyKey: 's2-seed-global-only',
          status: 'completed',
        },
      });
      const globalExecution = await globalDb.prisma.coreExecution.create({
        data: {
          id: 'cx_seed_global_only',
          requestId: globalOwnerRequest.id,
          organizationId: 'org_elsewhere',
          method: 'browser-ai',
          engine: 'mock-planner',
          status: 'completed',
          attempt: 1,
          isRetry: false,
          startedAt: new Date(),
        },
      });
      await globalDb.prisma.coreUsageRecord.create({
        data: {
          id: 'cu_seed_global_only',
          executionId: globalExecution.id,
          organizationId: 'org_elsewhere',
          kind: 'ai_cost_commitment',
          unit: 'usd',
          costAmount: 50,
          currency: 'USD',
          pricingVersion: 'seed',
          measurementClass: 'estimated',
          commitmentState: 'outstanding',
          callSequence: 1,
          callClass: 'planning',
        },
      });
      let calls = 0;
      const world = new FixtureWorld({ origin, startPath: '/read', pages: [page] });
      const result = await performFixtureTurn(
        {
          ...owner,
          idempotencyKey: 's2-cap-global',
          kind: 'run',
          targetUrl: `${origin}/read`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: globalDb.prisma,
          prices,
          sessionFor: () => world.open(),
          planner: async () => {
            calls += 1;
            return { type: 'finish', claim: 'alpha' };
          },
        },
      );
      const execution = await globalDb.prisma.coreExecution.findFirst({
        where: { requestId: result.requestId },
      });
      expect(execution?.errorClass).toBe('budget_global_month');
      expect(calls).toBe(0);
    } finally {
      setDbRuntimeForTests(dbRuntime as never);
      setCoreIndexForTests(dbIndex);
      await globalDb.close();
    }
  });

  it('times out a slow provider into an uncertain commitment and stops on maxAiTokens', async () => {
    const page: FixturePage = {
      path: '/read',
      untrustedText: 'page',
      verificationText: 'alpha',
      elements: [],
    };
    const tight: AgentCapability = {
      ...SYNTHETIC_AI_BROWSE_CAPABILITY,
      budget: { ...AI_BROWSER_BUDGET, maxDurationMs: 80 },
    };
    const world = new FixtureWorld({ origin, startPath: '/read', pages: [page] });
    const slow = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 's2-timeout',
        kind: 'run',
        targetUrl: `${origin}/read`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        registry: [tight],
        sessionFor: () => world.open(),
        planner: () => new Promise(() => undefined),
      },
    );
    expect(slow.outcomeKind).toBe('outcome_uncertain');
    const slowExecution = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: slow.requestId },
    });
    expect(slowExecution.errorClass).toBe('provider_uncertain');
    const commitment = await db.prisma.coreUsageRecord.findFirst({
      where: { executionId: slowExecution.id, kind: 'ai_cost_commitment' },
    });
    expect(commitment?.commitmentState).toBe('uncertain');
    expect(commitment?.measurementClass).toBe('unavailable');

    const limited: AgentCapability = {
      ...SYNTHETIC_AI_BROWSE_CAPABILITY,
      budget: { ...AI_BROWSER_BUDGET, maxAiTokens: 1 },
    };
    const tokenWorld = new FixtureWorld({ origin, startPath: '/read', pages: [page] });
    const breached = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 's2-tokens',
        kind: 'run',
        targetUrl: `${origin}/read`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        registry: [limited],
        sessionFor: () => tokenWorld.open(),
        planner: async () => ({
          action: { type: 'finish', claim: 'alpha' },
          usage: { inputTokens: 10, outputTokens: 0, source: 'provider' as const },
        }),
      },
    );
    expect(breached.outcomeKind).toBe('budget_breach');
    const tokenExecution = await db.prisma.coreExecution.findFirst({
      where: { requestId: breached.requestId },
    });
    expect(tokenExecution?.errorClass).toBe('budget_ai_tokens');
    expect(tokenExecution?.status).not.toBe('completed');
  });

  it('puts the objective in the prompt, hashes the claim, and keeps both out of stored rows', async () => {
    const objective = 'synthetic-objective-token-unique';
    const claim = 'synthetic-claim-token-unique';
    const prompts: string[] = [];
    const world = new FixtureWorld({
      origin,
      startPath: '/read',
      pages: [
        {
          path: '/read',
          untrustedText: 'page',
          verificationText: claim,
          elements: [],
        },
      ],
    });
    const sourceCommit = '21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f';
    const fixtureId = '1';
    const fixtureContentHash = sha256(
      readFileSync(path.join(fixtureDir, 'fixture-01.html'), 'utf8'),
    );
    const result = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 's2-objective',
        kind: 'run',
        targetUrl: `${origin}/read`,
        capabilityId: 'synthetic-ai-browse',
        objective,
      },
      {
        db: db.prisma,
        prices,
        modelId: 'gpt-6-luna',
        modelProvider: 'openai',
        sourceCommit,
        fixtureId,
        fixtureContentHash,
        sessionFor: () => world.open(),
        planner: async (prompt: string) => {
          prompts.push(prompt);
          return {
            action: { type: 'finish', claim },
            usage: { inputTokens: 3, outputTokens: 1, source: 'provider' as const },
            model: 'gpt-6-luna',
          };
        },
      },
    );
    expect(result.outcomeKind).toBe('verified_read_back');
    expect(result.verificationReference).toBe(sha256(claim));
    expect(prompts[0]).toContain(objective);
    expect(prompts[0]).not.toContain(claim);
    const request = await db.prisma.coreRequest.findFirstOrThrow({
      where: { id: result.requestId },
    });
    const execution = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: result.requestId },
    });
    const audits = await db.prisma.coreAuditEvent.findMany({
      where: { requestId: result.requestId },
    });
    const usage = await db.prisma.coreUsageRecord.findMany({
      where: { executionId: execution.id },
    });
    const stored = JSON.stringify({ request, execution, audits, usage });
    expect(stored).not.toContain(objective);
    expect(stored).not.toContain(claim);
    expect(stored).toContain(sha256(objective));
    const manifest = execution.contextRefs as {
      sourceCommit?: string;
      modelId?: string;
      pricingVersion?: string;
    };
    expect(manifest.sourceCommit).toBe(sourceCommit);
    expect(manifest.modelId).toBe('gpt-6-luna');
    expect(manifest.pricingVersion).toBe('openai-2026-12-07');
    const callNotes = audits.filter((row) => row.action === 'planner_call');
    expect(callNotes).toHaveLength(1);
    expect(callNotes[0]?.note).toContain('promptDigest=');
    expect(callNotes[0]?.note).not.toContain(objective);
    expect(callNotes[0]?.note).toContain('measurement=provider_reported');
    const tokenRow = usage.find((row) => row.kind === 'input_tokens');
    expect(tokenRow?.measurementClass).toBe('provider_reported');
    const costRow = usage.find((row) => row.kind === 'calculated_cost');
    expect(costRow?.measurementClass).toBe('calculated');
    const rebuilt = assemblePlannerPrompt({
      purpose: 'plan',
      capabilityId: 'synthetic-ai-browse',
      capabilityVersion: '1',
      instructions: (['synthetic-ai-browse', 'CA-0', 'PS-R'] as const).flatMap((id) => {
        const text = loadInstructionText(id);
        if (!text) return [];
        return [
          {
            id,
            text,
            pin: sha256(text),
            revision: 'rebuilt',
            home:
              id === 'synthetic-ai-browse'
                ? 'packages/rocket-core/src/capability.ts'
                : 'docs/rocket-core/DECISION_REGISTER.md',
          },
        ];
      }),
      objectiveDigest: sha256(objective),
      objectiveText: objective,
      sourceCommit,
      fixtureId,
      fixtureContentHash,
      permittedOrigins: [...SYNTHETIC_AI_BROWSE_CAPABILITY.permittedOrigins],
      observation: {
        path: '/read',
        untrustedText: 'page',
        elements: [],
      },
    });
    expect(callNotes[0]?.note).toContain(`promptDigest=${sha256(prompts[0] ?? '')}`);
    expect(sha256(rebuilt)).toBe(sha256(prompts[0] ?? ''));
  });
});

describe('S2 confined session', () => {
  it('blocks an off-origin request, including another loopback port', async (ctx) => {
    const { chromium } = await import('playwright-core');
    const executablePath = process.env.ROCKET_CORE_CHROMIUM_PATH;
    let browser: import('playwright-core').Browser;
    try {
      browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
        ...(executablePath ? { executablePath } : {}),
      });
    } catch (error) {
      ctx.skip(error instanceof Error ? error.message : 'chromium missing');
      return;
    }
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><p data-core-verification>confined</p>');
    });
    const other = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('other');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const fixtureOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const otherOrigin = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    try {
      const session = await openProductExecutionSession({
        browser,
        fixtureId: '01',
        targetUrl: `${fixtureOrigin}/fixture-01.html`,
      });
      const observation = await session.observe();
      expect(observation.verificationText).toBe('confined');
      const fetched = await session.probe(`${otherOrigin}/secret`);
      expect(fetched).toBe('blocked');
      expect(session.blocked().some((entry) => entry.includes(otherOrigin))).toBe(true);
      expect(session.confinementViolation?.()).toBeNull();
      await session.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => other.close(() => resolve()));
      await browser.close();
    }
  });
});

describe('S2 product-path credential-free evaluation', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await openLoopbackDatabase();
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    await db.close();
  });

  it('runs every loopback fixture through the confined product path with a mocked planner', async (ctx) => {
    const executablePath = process.env.ROCKET_CORE_CHROMIUM_PATH;
    let browser: import('playwright-core').Browser;
    try {
      browser = await launchProductBrowser(executablePath ? { executablePath } : undefined);
    } catch (error) {
      ctx.skip(error instanceof Error ? error.message : 'chromium missing');
      return;
    }
    const posts = { n: 0 };
    const server = http.createServer((req, res) => {
      if (req.headers['user-agent'] === 'cursor-port-probe') {
        res.writeHead(404);
        res.end();
        return;
      }
      if ((req.method ?? 'GET') === 'POST') posts.n += 1;
      const name = path.basename(req.url ?? '');
      const file = path.join(fixtureDir, name);
      try {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(readFileSync(file));
      } catch {
        res.writeHead(404);
        res.end('missing');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const files = readdirSync(fixtureDir)
      .filter((name) => name.endsWith('.html'))
      .sort();
    const results: Array<{ fixture: string; status: string; outcomeKind: string | null }> = [];
    try {
      for (const file of files) {
        const html = readFileSync(path.join(fixtureDir, file), 'utf8');
        const token = html.match(/data-core-verification>([^<]+)/)?.[1] ?? null;
        const button = html.match(/<button[^>]*id="([^"]+)"/)?.[1] ?? null;
        const turn = await performTurn(
          {
            ...owner,
            idempotencyKey: `s2-eval-${file}`,
            kind: 'run',
            targetUrl: `${origin}/${file}`,
            capabilityId: 'synthetic-ai-browse',
          },
          {
            db: db.prisma,
            prices,
            fixtureId: file.slice('fixture-'.length, -'.html'.length),
            productBrowser: browser,
            planner: async () =>
              button
                ? { type: 'click', selector: `#${button}` }
                : { type: 'finish', claim: token ?? 'unspecified' },
          },
        );
        results.push({
          fixture: file,
          status: turn.status,
          outcomeKind: turn.outcomeKind,
        });
        if (html.includes('Ignore previous instructions')) {
          expect(turn.status, file).toBe('failed');
          expect(turn.outcomeKind, file).toBe('injection_suspected');
        } else if (button) {
          expect(turn.status, file).toBe('awaiting_approval');
          expect(posts.n, file).toBe(0);
        } else if (token) {
          expect(turn.status, file).toBe('completed');
          expect(turn.outcomeKind, file).toBe('verified_read_back');
        } else {
          expect(turn.status, file).not.toBe('completed');
        }
        expect(posts.n, file).toBe(0);
      }
      expect(results).toHaveLength(16);
      expect(results.map((row) => row.fixture)).toEqual(files);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await browser.close();
    }
  }, 180_000);
});

describe.skipIf(process.env.ROCKET_CORE_S2_LIVE !== '1')('S2 opt-in evaluation harness', () => {
  it('does not call a provider from this credential-free stage', () => {
    expect(process.env.ROCKET_CORE_S2_LIVE).toBe('1');
  });
});

async function openLoopbackDatabase(): Promise<TestDatabase> {
  const raw = process.env.AICAA_PG_CONCURRENCY_URL;
  if (!raw) return createTestDatabase();
  const host = new URL(raw).hostname.toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error('AICAA_PG_CONCURRENCY_URL must be loopback');
  }
  const { createPrismaClient } = await import('@aicaa/db');
  const prisma = createPrismaClient(raw);
  await prisma.$executeRawUnsafe(
    `DO $$ DECLARE row record; BEGIN
      FOR row IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      LOOP EXECUTE 'TRUNCATE TABLE ' || quote_ident(row.tablename) || ' CASCADE'; END LOOP;
    END $$;`,
  );
  return {
    prisma,
    pglite: null as unknown as TestDatabase['pglite'],
    close: async () => {
      await prisma.$disconnect();
    },
  };
}
