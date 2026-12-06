import {
  budgetBreach,
  injectionSuspected,
  judgeVerification,
  toWorkflowDefinition,
  SYNTHETIC_PAGE_READ_CAPABILITY,
  type BudgetUsage,
  type ExecutionBudget,
  type ExecutionRecord,
  type ExecutorObservation,
  type WorkflowDefinition,
} from './rules';
import { sha256Hex } from './digest';
import { assertLoopbackHttpUrl, CORE_VERIFICATION_SELECTOR, LoopbackUrlError } from './loopback';
import { verifySyntheticPage } from './verifier';

export { assertLoopbackHttpUrl, CORE_VERIFICATION_SELECTOR, LoopbackUrlError };

function observation(
  partial: Omit<ExecutorObservation, 'durationMs'> & { started: number },
): ExecutorObservation {
  return {
    stopped: partial.stopped,
    outcomeKind: partial.outcomeKind,
    claimDigest: partial.claimDigest,
    errorClass: partial.errorClass,
    steps: partial.steps,
    attempt: partial.attempt,
    isRetry: partial.isRetry,
    durationMs: Date.now() - partial.started,
    stopReason: partial.stopReason,
  };
}

/**
 * Executor half of synthetic-page-read. It returns a claim digest or a stop.
 * It does not decide completion; the verifier reads the page again.
 */
export async function executeSyntheticPage(
  _workflow: WorkflowDefinition,
  input: { targetUrl: string },
  budget: ExecutionBudget,
): Promise<ExecutorObservation> {
  const started = Date.now();
  const targetUrl = input.targetUrl;
  assertLoopbackHttpUrl(targetUrl);

  const usage = (): BudgetUsage => ({
    steps: 0,
    aiTokens: 0,
    durationMs: Date.now() - started,
    retries: 0,
    estimatedCostUsd: 0,
  });

  const before = budgetBreach({ ...usage(), steps: 1 }, budget);
  if (before) {
    return observation({
      started,
      stopped: true,
      outcomeKind: 'budget_breach',
      claimDigest: null,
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
        return observation({
          started,
          stopped: true,
          outcomeKind: 'http_forbidden',
          claimDigest: null,
          errorClass: 'http_403',
          steps,
          attempt,
          isRetry: attempt > 1,
          stopReason: 'http_403',
        });
      }
      if (retries >= budget.maxReadOnlyRetries) {
        return observation({
          started,
          stopped: true,
          outcomeKind: 'http_429',
          claimDigest: null,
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
        return observation({
          started,
          stopped: true,
          outcomeKind: 'budget_breach',
          claimDigest: null,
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
        return observation({
          started,
          stopped: true,
          outcomeKind: 'budget_breach',
          claimDigest: null,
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
      return observation({
        started,
        stopped: true,
        outcomeKind: 'budget_breach',
        claimDigest: null,
        errorClass: 'budget_steps',
        steps,
        attempt,
        isRetry: attempt > 1,
        stopReason: 'steps',
      });
    }
    const claim =
      (await page
        .locator(CORE_VERIFICATION_SELECTOR)
        .innerText()
        .catch(() => '')) ?? '';
    steps += 1;
    if (injectionSuspected(claim)) {
      return observation({
        started,
        stopped: true,
        outcomeKind: 'injection_suspected',
        claimDigest: null,
        errorClass: 'injection_suspected',
        steps,
        attempt,
        isRetry: attempt > 1,
        stopReason: 'injection_suspected',
      });
    }
    return observation({
      started,
      stopped: false,
      outcomeKind: null,
      claimDigest: claim ? sha256Hex(claim) : null,
      errorClass: null,
      steps,
      attempt,
      isRetry: attempt > 1,
      stopReason: null,
    });
  } finally {
    await browser.close();
  }
}

/**
 * Public MS-A entry. Loopback and the pre-launch budget check stay here.
 * Completion is the verifier's judgment, not the executor's claim.
 */
export async function readSyntheticPage(
  targetUrl: string,
  budget: ExecutionBudget,
): Promise<ExecutionRecord> {
  const started = Date.now();
  assertLoopbackHttpUrl(targetUrl);
  const breach = budgetBreach(
    { steps: 1, aiTokens: 0, durationMs: Date.now() - started, retries: 0, estimatedCostUsd: 0 },
    budget,
  );
  if (breach) {
    return {
      status: 'failed',
      outcomeKind: 'budget_breach',
      verificationReference: null,
      errorClass: `budget_${breach}`,
      steps: 0,
      attempt: 1,
      isRetry: false,
      durationMs: Date.now() - started,
      stopReason: breach,
    };
  }
  const observed = await executeSyntheticPage(
    toWorkflowDefinition(SYNTHETIC_PAGE_READ_CAPABILITY),
    { targetUrl },
    budget,
  );
  const verifier = observed.stopped ? null : await verifySyntheticPage({ targetUrl, budget });
  const judgment = judgeVerification(observed, verifier);
  return {
    status: judgment.coreStatus,
    outcomeKind: judgment.outcomeKind,
    verificationReference: judgment.verificationReference,
    errorClass: judgment.errorClass,
    steps: judgment.steps,
    attempt: judgment.attempt,
    isRetry: judgment.isRetry,
    durationMs: judgment.durationMs,
    stopReason: judgment.stopReason,
  };
}
