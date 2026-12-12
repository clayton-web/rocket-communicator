import { access } from 'node:fs/promises';

import {
  assessStep6Browse,
  inspectResponse,
  STEP6_BROWSE_TARGETS,
  step6FallbackTarget,
  type Step6BrowseTarget,
} from '@aicaa/s2-action';

/** Exact enable flag. Any other value, including "TRUE" or "1", stays off. */
export const STEP6_LIVE_PLANNER_FLAG = 'ROCKET_STEP6_LIVE_PLANNER';
export const STEP6_READONLY_CAPABILITY = 'step6.readonly';
/** Emergency-stop latch. Exit 77 writes this file. This path never removes it. */
export const ORG_STOP_LATCH_PATH = '/var/lib/rocket/org-stop';

const DEFAULT_MODEL = 'gpt-6.2-sol';
const DEFAULT_BASE = 'https://api.openai.com/v1';
const MAX_PAGE_CHARS = 4_000;
const MAX_ANSWER_CHARS = 2_000;

export interface StopLatch {
  isSet(): Promise<boolean>;
}

export interface LivePlannerConfig {
  readonly enabled: boolean;
  readonly apiKey: string | null;
  readonly baseUrl: string;
  readonly model: string;
}

/**
 * Off unless the flag is exactly `true` and an API key is present.
 * Placing the key is a separate owner step. This function does not log it.
 */
export function readLivePlannerConfig(
  env: Readonly<Record<string, string | undefined>>,
): LivePlannerConfig {
  const flag = env[STEP6_LIVE_PLANNER_FLAG];
  const apiKey =
    typeof env.OPENAI_API_KEY === 'string' && env.OPENAI_API_KEY.length > 0
      ? env.OPENAI_API_KEY
      : null;
  const baseUrl =
    typeof env.OPENAI_BASE_URL === 'string' && env.OPENAI_BASE_URL.length > 0
      ? env.OPENAI_BASE_URL.replace(/\/$/, '')
      : DEFAULT_BASE;
  const model =
    typeof env.OPENAI_MODEL === 'string' && env.OPENAI_MODEL.length > 0
      ? env.OPENAI_MODEL
      : DEFAULT_MODEL;
  return {
    enabled: flag === 'true' && apiKey !== null,
    apiKey,
    baseUrl,
    model,
  };
}

/** Unreadable latch counts as set. A missing file is clear. Never deletes the file. */
export function fileStopLatch(path = ORG_STOP_LATCH_PATH): StopLatch {
  return {
    async isSet() {
      try {
        await access(path);
        return true;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        return code !== 'ENOENT';
      }
    },
  };
}

export type Step6Outcome =
  | { readonly kind: 'answer'; readonly text: string }
  | {
      readonly kind: 'browse';
      readonly url: string;
      readonly host: string;
      readonly excerpt: string;
    }
  | { readonly kind: 'needs_gate'; readonly summary: string }
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'stopped' };

export interface LivePlanner {
  answer(input: { readonly objective: string }): Promise<Step6Outcome>;
}

type FetchImpl = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export interface LivePlannerOptions {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly modelFetch: FetchImpl;
  readonly pageFetch: FetchImpl;
  /** Database or test latch. Combined with the file latch. No argument skips either. */
  readonly latch: StopLatch;
  readonly fileLatch?: StopLatch;
  /** Test-only map from a permitted https URL to a local fixture URL. */
  readonly locatePage?: (permittedUrl: string) => string;
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function targetLines(): string {
  return STEP6_BROWSE_TARGETS.filter((target) => target.id !== 'weather-fallback')
    .map((target) => `- ${target.id}: ${target.hosts.join(', ')} (${target.role})`)
    .join('\n');
}

function systemPrompt(): string {
  return [
    'You are Rocket Core on a read-only Step 6 task.',
    'Reply with one JSON object and no other text.',
    'Use {"type":"answer","text":"..."} for an informational answer.',
    'Use {"type":"browse","url":"https://..."} to read one page on a permitted host.',
    'Permitted hosts:',
    targetLines(),
    'If the task would send, book, pay, sign, post, or change a record, reply {"type":"consequential","summary":"..."}.',
    'Do not invent another host.',
  ].join('\n');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function stopped(options: LivePlannerOptions): Promise<boolean> {
  const file = options.fileLatch ?? fileStopLatch();
  if (await file.isSet()) return true;
  return options.latch.isSet();
}

async function readPage(
  options: LivePlannerOptions,
  url: string,
): Promise<{ ok: true; excerpt: string } | { ok: false; transport: boolean; reason: string }> {
  const located = options.locatePage ? options.locatePage(url) : url;
  let status = 0;
  let body = '';
  try {
    const response = await options.pageFetch(located, { method: 'GET', headers: {} });
    status = response.status;
    body = await response.text();
  } catch {
    return { ok: false, transport: true, reason: 'unreachable' };
  }
  const inspected = inspectResponse({ status, body });
  if (inspected.action === 'stop') {
    return { ok: false, transport: false, reason: inspected.reason };
  }
  return { ok: true, excerpt: clip(body, MAX_PAGE_CHARS) };
}

async function browse(options: LivePlannerOptions, url: string): Promise<Step6Outcome> {
  const decision = assessStep6Browse(url);
  if (!decision.ok) return { kind: 'refused', reason: decision.reason };
  const first = await readPage(options, url);
  if (first.ok) return { kind: 'browse', url, host: decision.host, excerpt: first.excerpt };
  if (!first.transport) return { kind: 'refused', reason: first.reason };
  const fallback: Step6BrowseTarget | null = step6FallbackTarget(decision.targetId);
  if (!fallback) return { kind: 'refused', reason: first.reason };
  const fallbackUrl = `https://${fallback.hosts[0]}/`;
  const again = assessStep6Browse(fallbackUrl);
  if (!again.ok) return { kind: 'refused', reason: again.reason };
  const second = await readPage(options, fallbackUrl);
  if (!second.ok) return { kind: 'refused', reason: second.reason };
  return { kind: 'browse', url: fallbackUrl, host: again.host, excerpt: second.excerpt };
}

/**
 * OpenAI-backed read-only planner. Callers must pass mocked fetch in tests.
 * A set emergency-stop latch returns `stopped` and does not call the model or browse.
 */
export function createLivePlanner(options: LivePlannerOptions): LivePlanner {
  return {
    async answer(input) {
      if (await stopped(options)) return { kind: 'stopped' };
      const objective = input.objective.trim();
      if (objective.length === 0) return { kind: 'refused', reason: 'missing-objective' };
      let raw = '';
      try {
        const response = await options.modelFetch(`${options.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: options.model,
            messages: [
              { role: 'system', content: systemPrompt() },
              { role: 'user', content: clip(objective, MAX_ANSWER_CHARS) },
            ],
          }),
        });
        raw = await response.text();
      } catch {
        return { kind: 'refused', reason: 'model-unreachable' };
      }
      if (await stopped(options)) return { kind: 'stopped' };
      let parsed: unknown;
      try {
        const envelope = JSON.parse(raw) as { choices?: { message?: { content?: string } }[] };
        const content = envelope.choices?.[0]?.message?.content ?? '';
        parsed = JSON.parse(content);
      } catch {
        return { kind: 'refused', reason: 'invalid-model-output' };
      }
      if (!isRecord(parsed) || typeof parsed.type !== 'string') {
        return { kind: 'refused', reason: 'invalid-model-output' };
      }
      if (parsed.type === 'answer' && typeof parsed.text === 'string' && parsed.text.trim()) {
        return { kind: 'answer', text: clip(parsed.text.trim(), MAX_ANSWER_CHARS) };
      }
      if (parsed.type === 'browse' && typeof parsed.url === 'string') {
        return browse(options, parsed.url);
      }
      if (parsed.type === 'consequential') {
        const summary = typeof parsed.summary === 'string' ? clip(parsed.summary, 500) : '';
        return { kind: 'needs_gate', summary };
      }
      return { kind: 'refused', reason: 'invalid-model-output' };
    },
  };
}
