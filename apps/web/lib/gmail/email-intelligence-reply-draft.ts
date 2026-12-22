import 'server-only';
import { randomBytes } from 'node:crypto';
import {
  assertEmailIntelligenceDraftAiConfigured,
  createEmailReplyDraftProvider,
  isAiProviderError,
  readEmailIntelligenceDraftAiEnvConfig,
  type EmailReplyDraftHistoryItem,
  type EmailReplyDraftProvider,
  type EmailReplyDraftResult,
} from '@aicaa/ai';
import {
  buildSuggestedEmailReply,
  type EmailAttentionCategory,
  type EmailAttentionLevel,
} from '@aicaa/domain';
import {
  calculatedCostUsd,
  conservativeReservationUsd,
  parseSpendLimits,
  SPEND_LIMITS_OFF,
} from '@aicaa/rocket-core';
import type { DbClient } from '@aicaa/db';
import { loadCoreIndex } from '@/lib/core/core-db';
import { selectInstructions } from '@/lib/core/g1/folders';
import { routeTurn } from '@/lib/core/g1/policy';

export type EmailIntelligenceDraftSource = 'ai' | 'fallback';

export interface EmailIntelligenceDraftContext {
  organizationId: string;
  eventId: string;
  fromAddress: string;
  subject: string | null;
  snippet: string | null;
  excerpt: string | null;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  instruction: string | null;
  threadHistory: EmailReplyDraftHistoryItem[];
}

export interface EmailIntelligenceDraftResult {
  suggestedBody: string;
  source: EmailIntelligenceDraftSource;
  fallbackReason: string | null;
  historyUsed: boolean;
  knowledgeUsed: boolean;
}

export interface EmailIntelligenceDraftDeps {
  provider?: EmailReplyDraftProvider;
  skipConfigAssert?: boolean;
  spendAllows?: () => Promise<boolean>;
}

const DRAFT_MAX_OUTPUT_TOKENS = 800;
const DRAFT_PRICING_VERSION = 'ei-draft-v1';
const DRAFT_CALL_CLASS = 'ei_draft';
/** Conservative gpt-4o-mini-class bound used for EI draft reservations and settlement. */
const DRAFT_PRICE = { inputUsdPerToken: 0.00000015, outputUsdPerToken: 0.0000006 };

function sharedKnowledgeFor(input: EmailIntelligenceDraftContext): string | null {
  const message = [input.subject, input.excerpt, input.instruction].filter(Boolean).join(' ');
  if (!message.trim()) return null;
  try {
    const decision = routeTurn(message);
    const folders = decision.route === 'assistant' ? decision.folders : [];
    const selected = selectInstructions(message, decision, folders, 900);
    return selected.block.trim().length > 0 ? selected.block.trim() : null;
  } catch {
    return null;
  }
}

function draftSpendLimits(env: NodeJS.ProcessEnv = process.env) {
  return parseSpendLimits({
    taskLimitUsd: env.TASK_LIMIT_USD,
    monthLimitUsd: env.MONTH_LIMIT_USD,
  });
}

function reservationUsdFor(promptChars: number): number | null {
  return conservativeReservationUsd({
    promptChars,
    maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
    price: DRAFT_PRICE,
  });
}

function settledUsage(drafted: EmailReplyDraftResult) {
  if (
    typeof drafted.inputTokens !== 'number' ||
    typeof drafted.outputTokens !== 'number' ||
    !Number.isFinite(drafted.inputTokens) ||
    !Number.isFinite(drafted.outputTokens)
  ) {
    return null;
  }
  return {
    inputTokens: drafted.inputTokens,
    outputTokens: drafted.outputTokens,
    calculatedUsd: calculatedCostUsd({
      inputTokens: drafted.inputTokens,
      outputTokens: drafted.outputTokens,
      price: DRAFT_PRICE,
    }),
    pricingVersion: DRAFT_PRICING_VERSION,
    source: 'provider' as const,
  };
}

function fallbackDraft(
  input: EmailIntelligenceDraftContext,
  reason: string,
  knowledgeUsed: boolean,
): EmailIntelligenceDraftResult {
  return {
    suggestedBody: buildSuggestedEmailReply({
      fromAddress: input.fromAddress,
      subject: input.subject,
      category: input.category,
      attentionLevel: input.attentionLevel,
      instruction: input.instruction,
      excerpt: input.excerpt,
      threadSubjects: input.threadHistory
        .map((item) => item.subject)
        .filter((value): value is string => typeof value === 'string' && value.length > 0),
    }),
    source: 'fallback',
    fallbackReason: reason,
    historyUsed: input.threadHistory.length > 0,
    knowledgeUsed,
  };
}

/**
 * Contextual suggested reply on explicit Owner request.
 * Uses the dedicated EI drafting switch and existing OpenAI credentials. Never sends.
 */
export async function draftOwnerEmailIntelligenceReply(input: {
  db: DbClient;
  now: string;
  context: EmailIntelligenceDraftContext;
  deps?: EmailIntelligenceDraftDeps;
}): Promise<EmailIntelligenceDraftResult> {
  const knowledge = sharedKnowledgeFor(input.context);
  const knowledgeUsed = knowledge !== null;
  const historyUsed = input.context.threadHistory.length > 0;
  const promptChars =
    (input.context.subject?.length ?? 0) +
    (input.context.excerpt?.length ?? 0) +
    (input.context.instruction?.length ?? 0) +
    (knowledge?.length ?? 0) +
    input.context.threadHistory.reduce((sum, item) => sum + (item.excerpt?.length ?? 0), 0);

  if (input.deps?.spendAllows && !(await input.deps.spendAllows())) {
    return fallbackDraft(input.context, 'over_budget', knowledgeUsed);
  }

  if (!input.deps?.provider && !input.deps?.skipConfigAssert) {
    try {
      assertEmailIntelligenceDraftAiConfigured(readEmailIntelligenceDraftAiEnvConfig());
    } catch (error) {
      const reason =
        isAiProviderError(error) && error.code === 'AI_DISABLED'
          ? 'ai_disabled'
          : 'ai_unconfigured';
      return fallbackDraft(input.context, reason, knowledgeUsed);
    }
  }

  const parsedLimits = draftSpendLimits();
  if (!parsedLimits.ok) {
    return fallbackDraft(input.context, 'over_budget', knowledgeUsed);
  }
  const reservationUsd = reservationUsdFor(promptChars);
  const executionId = `eidraft_${randomBytes(12).toString('hex')}`.slice(0, 64);
  const core = await loadCoreIndex();
  const reserved = await core.reserveCoreSpend(input.db, {
    organizationId: input.context.organizationId,
    requestId: executionId,
    executionId,
    callSequence: 1,
    callClass: DRAFT_CALL_CLASS,
    reservationUsd,
    pricingVersion: DRAFT_PRICING_VERSION,
    limits:
      parsedLimits.limits.taskLimitUsd === null && parsedLimits.limits.monthLimitUsd === null
        ? SPEND_LIMITS_OFF
        : parsedLimits.limits,
    now: new Date(input.now),
  });
  if (reserved.outcome === 'refused') {
    return fallbackDraft(input.context, 'over_budget', knowledgeUsed);
  }

  try {
    const provider = input.deps?.provider ?? createEmailReplyDraftProvider();
    const drafted = await provider.draft({
      organizationId: input.context.organizationId,
      eventId: input.context.eventId,
      fromAddress: input.context.fromAddress,
      subject: input.context.subject,
      snippet: input.context.snippet,
      excerptContent: input.context.excerpt,
      threadHistory: input.context.threadHistory,
      ownerInstruction: input.context.instruction,
      sharedKnowledge: knowledge,
    });
    await core.settleCoreSpend(input.db, {
      organizationId: input.context.organizationId,
      executionId,
      callSequence: 1,
      usage: settledUsage(drafted),
    });
    const body = drafted.draftBody.trim();
    if (!body) {
      return fallbackDraft(input.context, 'ai_failed', knowledgeUsed);
    }
    return {
      suggestedBody: body,
      source: 'ai',
      fallbackReason: null,
      historyUsed,
      knowledgeUsed,
    };
  } catch (error) {
    await core.settleCoreSpend(input.db, {
      organizationId: input.context.organizationId,
      executionId,
      callSequence: 1,
      usage: null,
    });
    const reason = isAiProviderError(error) ? error.code.toLowerCase() : 'ai_failed';
    return fallbackDraft(input.context, reason, knowledgeUsed);
  }
}
