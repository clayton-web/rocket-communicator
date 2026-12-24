/**
 * Conversation quality comparison harness (Director ruling, Dec 16 2026).
 *
 * Builds the native Responses API request for each synthetic scenario in ./scenarios.ts,
 * prints the context sizes, and writes the bodies to requests.json for the optional live
 * runner (./live-runner.mjs). It makes no network call and needs no key.
 *
 *   pnpm --filter @aicaa/execution-host exec vitest run --config compare/vitest.compare.config.ts
 *
 * Output directory: CONVERSATION_COMPARE_DIR (default /tmp/rocket-conversation-compare).
 * Token counts are estimates (UTF-8 bytes / 4); the live runner reports provider counts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { type ContextTurn } from '../../../apps/web/lib/core/ask';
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
  it('builds the Responses API body for every scenario and reports context sizes', () => {
    const dir = process.env.CONVERSATION_COMPARE_DIR ?? '/tmp/rocket-conversation-compare';
    mkdirSync(dir, { recursive: true });
    const requests: unknown[] = [];
    const rows: Record<string, string | number>[] = [];
    for (const scenario of ALL_SCENARIOS) {
      const recent = recentOf(scenario.history);
      const v2 = assembleConversationV2(scenario.message, recent);
      const payload = parseConversationPayload(v2.json);
      expect(payload).not.toBeNull();
      const messages = conversationMessages(payload!, NOW);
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
      const v2HistoryChars = payload!.history.reduce((sum, item) => sum + item.content.length, 0);
      const v2Tokens =
        messages.reduce((sum, item) => sum + est(item.content ?? ''), 0) +
        est(JSON.stringify(CONVERSATION_TOOLS));
      rows.push({
        scenario: scenario.id,
        priorTurns: scenario.history.length,
        v2Turns: v2.included.length,
        historyChars: fullHistoryChars,
        v2HistoryChars,
        v2InputTokensEst: v2Tokens,
      });
      requests.push({
        scenario: scenario.id,
        category: scenario.category,
        title: scenario.title,
        message: scenario.message,
        v2: v2Body,
      });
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
