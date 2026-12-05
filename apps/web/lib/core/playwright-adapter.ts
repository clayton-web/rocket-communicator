import { createHash } from 'node:crypto';

import {
  budgetBreach,
  injectionSuspected,
  type BudgetUsage,
  type CoreStatus,
  type ExecutionBudget,
} from './rules';

export interface ExecutionRecord {
  status: CoreStatus;
  outcomeKind: string | null;
  verificationReference: string | null;
  errorClass: string | null;
  steps: number;
  attempt: number;
  isRetry: boolean;
  durationMs: number;
  stopReason: string | null;
}

const VERIFICATION_SELECTOR = '[data-core-verification]';

export function assertLoopbackHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LoopbackUrlError('invalid_url');
  }
  if (url.protocol !== 'http:' || url.username !== '' || url.password !== '') {
    throw new LoopbackUrlError('external_target');
  }
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    throw new LoopbackUrlError('external_target');
  }
  return url;
}

export class LoopbackUrlError extends Error {
  readonly code: 'invalid_url' | 'external_target';

  constructor(code: 'invalid_url' | 'external_target') {
    super(code);
    this.name = 'LoopbackUrlError';
    this.code = code;
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function stopped(
  partial: Omit<ExecutionRecord, 'durationMs'> & { started: number },
): ExecutionRecord {
  return {
    status: partial.status,
    outcomeKind: partial.outcomeKind,
    verificationReference: partial.verificationReference,
    errorClass: partial.errorClass,
    steps: partial.steps,
    attempt: partial.attempt,
    isRetry: partial.isRetry,
    durationMs: Date.now() - partial.started,
    stopReason: partial.stopReason,
  };
}

/**
 * Self-hosted Playwright adapter. Chromium is launched only for a loopback HTTP URL.
 * The verification reference is the hash of a second, independent read, not the first read.
 */
export async function readSyntheticPage(
  targetUrl: string,
  budget: ExecutionBudget,
): Promise<ExecutionRecord> {
  const started = Date.now();
  assertLoopbackHttpUrl(targetUrl);

  const usage = (): BudgetUsage => ({
    steps: 0,
    aiTokens: 0,
    durationMs: Date.now() - started,
    retries: 0,
    estimatedCostUsd: 0,
  });

  const initial = usage();
  const before = budgetBreach({ ...initial, steps: 1 }, budget);
  if (before) {
    return stopped({
      started,
      status: 'failed',
      outcomeKind: 'budget_breach',
      verificationReference: null,
      errorClass: `budget_${before}`,
      steps: 0,
      attempt: 1,
      isRetry: false,
      stopReason: before,
    });
  }

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  let steps = 0;
  let retries = 0;
  let attempt = 1;
  try {
    const page = await browser.newPage();
    let response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 10_000 });
    steps += 1;

    while (response && (response.status() === 429 || response.status() === 403)) {
      if (response.status() === 403) {
        return stopped({
          started,
          status: 'failed',
          outcomeKind: 'http_forbidden',
          verificationReference: null,
          errorClass: 'http_403',
          steps,
          attempt,
          isRetry: attempt > 1,
          stopReason: 'http_403',
        });
      }
      if (retries >= budget.maxReadOnlyRetries) {
        return stopped({
          started,
          status: 'failed',
          outcomeKind: 'http_429',
          verificationReference: null,
          errorClass: 'retries_exhausted',
          steps,
          attempt,
          isRetry: attempt > 1,
          stopReason: 'retries',
        });
      }
      const retryAfter = Number(response.headers()['retry-after'] ?? '0');
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
      const projected = Date.now() - started + waitMs;
      if (
        budgetBreach({ ...usage(), steps, retries: retries + 1, durationMs: projected }, budget)
      ) {
        return stopped({
          started,
          status: 'failed',
          outcomeKind: 'budget_breach',
          verificationReference: null,
          errorClass: 'budget_duration',
          steps,
          attempt,
          isRetry: attempt > 1,
          stopReason: 'duration',
        });
      }
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      retries += 1;
      attempt += 1;
      if (
        budgetBreach(
          { ...usage(), steps: steps + 1, retries, durationMs: Date.now() - started },
          budget,
        )
      ) {
        return stopped({
          started,
          status: 'failed',
          outcomeKind: 'budget_breach',
          verificationReference: null,
          errorClass: 'budget_steps',
          steps,
          attempt,
          isRetry: true,
          stopReason: 'steps',
        });
      }
      response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 10_000 });
      steps += 1;
    }

    if (
      budgetBreach(
        { ...usage(), steps: steps + 1, retries, durationMs: Date.now() - started },
        budget,
      )
    ) {
      return stopped({
        started,
        status: 'failed',
        outcomeKind: 'budget_breach',
        verificationReference: null,
        errorClass: 'budget_steps',
        steps,
        attempt,
        isRetry: attempt > 1,
        stopReason: 'steps',
      });
    }
    const claim =
      (await page
        .locator(VERIFICATION_SELECTOR)
        .innerText()
        .catch(() => '')) ?? '';
    steps += 1;
    if (injectionSuspected(claim)) {
      return stopped({
        started,
        status: 'failed',
        outcomeKind: 'injection_suspected',
        verificationReference: null,
        errorClass: 'injection_suspected',
        steps,
        attempt,
        isRetry: attempt > 1,
        stopReason: 'injection_suspected',
      });
    }

    if (
      budgetBreach(
        { ...usage(), steps: steps + 1, retries, durationMs: Date.now() - started },
        budget,
      )
    ) {
      return stopped({
        started,
        status: 'failed',
        outcomeKind: 'budget_breach',
        verificationReference: null,
        errorClass: 'budget_steps',
        steps,
        attempt,
        isRetry: attempt > 1,
        stopReason: 'steps',
      });
    }
    const readBackPage = await browser.newPage();
    await readBackPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 10_000 });
    steps += 1;
    const readBack =
      (await readBackPage
        .locator(VERIFICATION_SELECTOR)
        .innerText()
        .catch(() => '')) ?? '';
    steps += 1;
    if (injectionSuspected(readBack)) {
      return stopped({
        started,
        status: 'failed',
        outcomeKind: 'injection_suspected',
        verificationReference: null,
        errorClass: 'injection_suspected',
        steps,
        attempt,
        isRetry: attempt > 1,
        stopReason: 'injection_suspected',
      });
    }
    if (!readBack) {
      return stopped({
        started,
        status: 'failed',
        outcomeKind: 'verification_missing',
        verificationReference: null,
        errorClass: 'verification_missing',
        steps,
        attempt,
        isRetry: attempt > 1,
        stopReason: 'verification_missing',
      });
    }
    const verificationReference = sha256(readBack);
    const status: CoreStatus = claim === readBack ? 'completed' : 'outcome_uncertain';
    return stopped({
      started,
      status,
      outcomeKind: status === 'completed' ? 'verified_read_back' : 'read_back_mismatch',
      verificationReference,
      errorClass: status === 'completed' ? null : 'read_back_mismatch',
      steps,
      attempt,
      isRetry: attempt > 1,
      stopReason: null,
    });
  } finally {
    await browser.close();
  }
}
