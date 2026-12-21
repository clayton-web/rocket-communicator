import 'server-only';
import {
  assertSuggestionAiConfigured,
  createEmailReplyDraftProvider,
  isAiProviderError,
  readSuggestionAiEnvConfig,
  type EmailReplyDraftHistoryItem,
  type EmailReplyDraftProvider,
} from '@aicaa/ai';
import {
  buildSuggestedEmailReply,
  type EmailAttentionCategory,
  type EmailAttentionLevel,
} from '@aicaa/domain';
import {
  conservativeReservationUsd,
  parseSpendLimits,
  withinSpendLimits,
} from '@aicaa/rocket-core';
import type { DbClient } from '@aicaa/db';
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
/** Conservative gpt-4o-mini-class bound used only when Core spend ceilings are on. */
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

async function organizationMonthSpendUsd(
  db: DbClient,
  organizationId: string,
  now: string,
): Promise<number> {
  const at = new Date(now);
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
  const rows = await db.coreUsageRecord.findMany({
    where: {
      organizationId,
      recordedAt: { gte: start, lt: end },
      kind: { in: ['ai_cost_commitment', 'reservation'] },
    },
    select: { costAmount: true, commitmentState: true, kind: true },
  });
  let total = 0;
  for (const row of rows) {
    if (row.costAmount == null || !Number.isFinite(row.costAmount)) continue;
    if (row.kind === 'reservation' && row.commitmentState === 'settled') continue;
    if (
      row.commitmentState === 'released' ||
      (row.kind === 'ai_cost_commitment' &&
        row.commitmentState !== 'outstanding' &&
        row.commitmentState !== 'uncertain' &&
        row.commitmentState !== 'settled' &&
        row.commitmentState !== null)
    ) {
      continue;
    }
    total += row.costAmount;
  }
  return total;
}

export async function emailIntelligenceDraftSpendAllows(input: {
  db: DbClient;
  organizationId: string;
  now: string;
  promptChars: number;
  env?: NodeJS.ProcessEnv;
}): Promise<boolean> {
  const env = input.env ?? process.env;
  const parsed = parseSpendLimits({
    taskLimitUsd: env.TASK_LIMIT_USD,
    monthLimitUsd: env.MONTH_LIMIT_USD,
  });
  if (!parsed.ok) return false;
  if (parsed.limits.taskLimitUsd === null && parsed.limits.monthLimitUsd === null) {
    return true;
  }
  const reservationUsd = conservativeReservationUsd({
    promptChars: input.promptChars,
    maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
    price: DRAFT_PRICE,
  });
  if (reservationUsd === null) return false;
  const monthUsd = await organizationMonthSpendUsd(input.db, input.organizationId, input.now);
  return withinSpendLimits({
    taskUsd: 0,
    organizationMonthUsd: monthUsd,
    globalMonthUsd: monthUsd,
    reservationUsd,
    limits: parsed.limits,
  }).ok;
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
 * Uses the existing A6 OpenAI-compatible path. Never sends.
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

  const spendAllows =
    input.deps?.spendAllows ??
    (() =>
      emailIntelligenceDraftSpendAllows({
        db: input.db,
        organizationId: input.context.organizationId,
        now: input.now,
        promptChars,
      }));
  if (!(await spendAllows())) {
    return fallbackDraft(input.context, 'over_budget', knowledgeUsed);
  }

  if (!input.deps?.provider && !input.deps?.skipConfigAssert) {
    try {
      assertSuggestionAiConfigured(readSuggestionAiEnvConfig());
    } catch (error) {
      const reason =
        isAiProviderError(error) && error.code === 'AI_DISABLED'
          ? 'ai_disabled'
          : 'ai_unconfigured';
      return fallbackDraft(input.context, reason, knowledgeUsed);
    }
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
    const reason = isAiProviderError(error) ? error.code.toLowerCase() : 'ai_failed';
    return fallbackDraft(input.context, reason, knowledgeUsed);
  }
}
