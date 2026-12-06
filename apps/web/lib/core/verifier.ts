import {
  budgetBreach,
  injectionSuspected,
  type ExecutionBudget,
  type VerifierObservation,
} from './rules';
import { sha256Hex } from './digest';
import { assertLoopbackHttpUrl, CORE_VERIFICATION_SELECTOR } from './loopback';

/**
 * Independent read-back. This function does not receive the executor's claim.
 * The coordinator compares the digests.
 */
export async function verifySyntheticPage(input: {
  targetUrl: string;
  budget: ExecutionBudget;
}): Promise<VerifierObservation> {
  const started = Date.now();
  assertLoopbackHttpUrl(input.targetUrl);
  const breach = budgetBreach(
    { steps: 1, aiTokens: 0, durationMs: 0, retries: 0, estimatedCostUsd: 0 },
    input.budget,
  );
  if (breach) {
    return {
      readBackDigest: null,
      verificationReference: null,
      steps: 0,
      durationMs: Date.now() - started,
      outcomeKind: 'budget_breach',
      errorClass: `budget_${breach}`,
      stopReason: breach,
    };
  }

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(input.targetUrl, { waitUntil: 'domcontentloaded', timeout: 10_000 });
    const readBack =
      (await page
        .locator(CORE_VERIFICATION_SELECTOR)
        .innerText()
        .catch(() => '')) ?? '';
    const steps = 2;
    const durationMs = Date.now() - started;
    if (injectionSuspected(readBack)) {
      return {
        readBackDigest: null,
        verificationReference: null,
        steps,
        durationMs,
        outcomeKind: 'injection_suspected',
        errorClass: 'injection_suspected',
        stopReason: 'injection_suspected',
      };
    }
    if (!readBack) {
      return {
        readBackDigest: null,
        verificationReference: null,
        steps,
        durationMs,
        outcomeKind: 'verification_missing',
        errorClass: 'verification_missing',
        stopReason: 'verification_missing',
      };
    }
    const digest = sha256Hex(readBack);
    return {
      readBackDigest: digest,
      verificationReference: digest,
      steps,
      durationMs,
      outcomeKind: null,
      errorClass: null,
      stopReason: null,
    };
  } finally {
    await browser.close();
  }
}
