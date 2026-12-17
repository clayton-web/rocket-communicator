/**
 * Conversation quality comparison harness (Director ruling, Dec 16 2026).
 *
 * Runs the current (Step 6) and the v2 prompt and context builders over the synthetic
 * scenarios in ./scenarios.ts, prints the context sizes, and writes the exact request
 * bodies both paths would send to requests.json for the optional live runner
 * (./live-runner.mjs). It makes no network call and needs no key.
 *
 *   pnpm --filter @aicaa/execution-host exec vitest run --config compare/vitest.compare.config.ts
 *
 * Output directory: CONVERSATION_COMPARE_DIR (default /tmp/rocket-conversation-compare).
 * Token counts are estimates (UTF-8 bytes / 4); the live runner reports provider counts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { assembleAskPrompt, type ContextTurn } from '../../../apps/web/lib/core/ask';
import { assembleConversationV2 } from '../../../apps/web/lib/core/conversation-v2';
import {
  CONVERSATION_DEFAULT_MAX_OUTPUT_TOKENS,
  CONVERSATION_RESPONSE_TOOLS,
  CONVERSATION_TOOLS,
  conversationInput,
  conversationMessages,
  conversationSystemPrompt,
  parseConversationPayload,
} from '../src/conversation';
import { step6SystemPrompt, STEP6_REASONING_EFFORT } from '../src/live-planner';
import { STEP6_DEFAULT_MAX_OUTPUT_TOKENS } from '../src/step6-spend';
import { ALL_SCENARIOS, REGRESSION_SCENARIO_IDS } from './scenarios';

const NOW = Date.parse('2026-12-17T17:00:00Z');
const MODEL = 'gpt-6.2-sol';
const encoder = new TextEncoder();
const est = (text: string) => Math.ceil(encoder.encode(text).length / 4);

function recentOf(history: readonly { message: string; answer: string }[]): ContextTurn[] {
  return history
    .map((turn, index) => ({
      requestId: `cr_t${index}`,
      message: turn.message,
      answer: turn.answer,
    }))
    .reverse();
}

describe('conversation comparison (builders only, no network)', () => {
  it('builds both request bodies for every scenario and reports context sizes', () => {
    const dir = process.env.CONVERSATION_COMPARE_DIR ?? '/tmp/rocket-conversation-compare';
    mkdirSync(dir, { recursive: true });
    const requests: unknown[] = [];
    const rows: Record<string, string | number>[] = [];
    for (const scenario of ALL_SCENARIOS) {
      const recent = recentOf(scenario.history);
      const legacy = assembleAskPrompt(scenario.message, recent);
      const legacyUser = legacy.prompt.slice(0, 2_000);
      const legacyBody = {
        model: MODEL,
        max_completion_tokens: STEP6_DEFAULT_MAX_OUTPUT_TOKENS,
        reasoning_effort: STEP6_REASONING_EFFORT,
        messages: [
          { role: 'system', content: step6SystemPrompt() },
          { role: 'user', content: legacyUser },
        ],
      };
      const v2 = assembleConversationV2(scenario.message, recent);
      const payload = parseConversationPayload(v2.json);
      expect(payload).not.toBeNull();
      const messages = conversationMessages(payload!, NOW);
      // Conversation v2 calls the Responses API (corrections, Dec 16).
      const v2Body = {
        model: MODEL,
        instructions: conversationSystemPrompt(NOW, payload!.instructions),
        input: conversationInput(payload!),
        tools: CONVERSATION_RESPONSE_TOOLS,
        tool_choice: 'auto',
        parallel_tool_calls: false,
        reasoning: { effort: 'medium' },
        max_output_tokens: CONVERSATION_DEFAULT_MAX_OUTPUT_TOKENS,
        store: false,
      };
      const fullHistoryChars = scenario.history.reduce(
        (sum, turn) => sum + turn.message.length + turn.answer.length,
        0,
      );
      // History text the current builder keeps after its 300/600-character clipping.
      const kept = new Set(legacy.included);
      const legacyHistoryChars = recent
        .filter((turn) => kept.has(turn.requestId))
        .reduce(
          (sum, turn) =>
            sum +
            Math.min((turn.message ?? '').length, 300) +
            Math.min((turn.answer ?? '').length, 600),
          0,
        );
      const v2HistoryChars = payload!.history.reduce((sum, item) => sum + item.content.length, 0);
      const legacyTokens = est(step6SystemPrompt()) + est(legacyUser);
      const v2Tokens =
        messages.reduce((sum, item) => sum + est(item.content ?? ''), 0) +
        est(JSON.stringify(CONVERSATION_TOOLS));
      rows.push({
        scenario: scenario.id,
        priorTurns: scenario.history.length,
        legacyTurns: legacy.included.length,
        v2Turns: v2.included.length,
        historyChars: fullHistoryChars,
        legacyHistoryChars,
        v2HistoryChars,
        legacyInputTokensEst: legacyTokens,
        v2InputTokensEst: v2Tokens,
      });
      requests.push({
        scenario: scenario.id,
        category: scenario.category,
        title: scenario.title,
        message: scenario.message,
        legacy: legacyBody,
        v2: v2Body,
      });
      // v2 never loses a turn that fits, and never clips one.
      expect(v2.included.length).toBeGreaterThanOrEqual(legacy.included.length);
    }
    writeFileSync(
      path.join(dir, 'requests.json'),
      JSON.stringify({ model: MODEL, generatedFor: NOW, requests }, null, 2),
    );
    writeFileSync(path.join(dir, 'context-sizes.json'), JSON.stringify(rows, null, 2));
    // The six regression scenarios only, for the bounded regression run (v2 only).
    const regression = REGRESSION_SCENARIO_IDS.map((id) => {
      const found = (requests as { scenario: string }[]).find((item) => item.scenario === id);
      expect(found, `regression scenario ${id}`).toBeDefined();
      return found;
    });
    writeFileSync(
      path.join(dir, 'regression-requests.json'),
      JSON.stringify(
        {
          model: MODEL,
          generatedFor: NOW,
          regression: REGRESSION_SCENARIO_IDS,
          requests: regression,
        },
        null,
        2,
      ),
    );
    console.table(rows);
  });
});
