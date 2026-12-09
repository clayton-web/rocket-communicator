import type { ComputerAction, ParseResult } from '../action.js';
import {
  allowedKeys,
  deltas,
  hasKeys,
  isRecord,
  point,
  readInt,
  readKeyName,
  readNormalized,
  readText,
  readUrl,
  readUsage,
  splitChord,
} from '../read.js';

const INTERACTION_USAGE = [
  'total_input_tokens',
  'total_output_tokens',
  'total_cached_tokens',
  'total_thought_tokens',
  'input_tokens_by_modality',
  'output_tokens_by_modality',
  'cached_tokens_by_modality',
  'tool_use_tokens_by_modality',
  'cost',
  'cost_usd',
  'total_cost',
] as const;

const GENERATE_USAGE = [
  'promptTokenCount',
  'candidatesTokenCount',
  'totalTokenCount',
  'thoughtsTokenCount',
  'cachedContentTokenCount',
  'cost',
  'cost_usd',
  'total_cost',
] as const;

const OPTIONAL = ['intent', 'safety_decision'] as const;

function invalid(): ParseResult {
  return { ok: false, reason: 'AI_INVALID_OUTPUT' };
}

function unsupported(): ParseResult {
  return { ok: false, reason: 'AI_UNSUPPORTED_RESPONSE' };
}

function optionalTail(value: Record<string, unknown>): boolean {
  if (
    value.intent !== undefined &&
    (typeof value.intent !== 'string' || value.intent.length > 500)
  ) {
    return false;
  }
  if (value.safety_decision === undefined) return true;
  if (!isRecord(value.safety_decision)) return false;
  if (!allowedKeys(value.safety_decision, ['explanation', 'decision'])) return false;
  const explanation = value.safety_decision.explanation;
  const decision = value.safety_decision.decision;
  if (
    explanation !== undefined &&
    (typeof explanation !== 'string' || explanation.length > 2_000)
  ) {
    return false;
  }
  if (decision !== undefined && (typeof decision !== 'string' || decision.length > 64))
    return false;
  return true;
}

function clicksFor(
  name: string,
): { clicks: 1 | 2 | 3; button: 'left' | 'right' | 'middle' } | null {
  if (name === 'click' || name === 'click_at') return { clicks: 1, button: 'left' };
  if (name === 'double_click') return { clicks: 2, button: 'left' };
  if (name === 'triple_click') return { clicks: 3, button: 'left' };
  if (name === 'right_click') return { clicks: 1, button: 'right' };
  if (name === 'middle_click') return { clicks: 1, button: 'middle' };
  return null;
}

function parseCall(
  name: string,
  args: Record<string, unknown>,
): ComputerAction | 'invalid' | 'unsupported' {
  if (!optionalTail(args)) return 'invalid';
  const click = clicksFor(name);
  if (click) {
    if (!allowedKeys(args, ['x', 'y', ...OPTIONAL]) || !hasKeys(args, ['x', 'y'])) return 'invalid';
    const x = readNormalized(args.x);
    const y = readNormalized(args.y);
    if (x === null || y === null) return 'invalid';
    return {
      kind: 'click',
      target: point(x, y, 'normalized-1000'),
      button: click.button,
      clicks: click.clicks,
      modified: false,
    };
  }
  if (name === 'type' || name === 'type_text_at') {
    const fields = ['text', 'x', 'y', 'press_enter', 'clear_before_typing', ...OPTIONAL];
    if (!allowedKeys(args, fields) || !hasKeys(args, ['text'])) return 'invalid';
    const text = readText(args.text);
    if (!text) return 'invalid';
    const positioned = args.x !== undefined || args.y !== undefined || name === 'type_text_at';
    let target = null;
    if (positioned) {
      if (!hasKeys(args, ['x', 'y'])) return 'invalid';
      const x = readNormalized(args.x);
      const y = readNormalized(args.y);
      if (x === null || y === null) return 'invalid';
      target = point(x, y, 'normalized-1000');
    }
    const submitDefault = name === 'type_text_at';
    if (args.press_enter !== undefined && typeof args.press_enter !== 'boolean') return 'invalid';
    if (args.clear_before_typing !== undefined && typeof args.clear_before_typing !== 'boolean') {
      return 'invalid';
    }
    const submit = args.press_enter === undefined ? submitDefault : args.press_enter;
    const clear =
      args.clear_before_typing === undefined ? name === 'type_text_at' : args.clear_before_typing;
    return { kind: 'type', text, target, submit, clear };
  }
  if (name === 'scroll' || name === 'scroll_at') {
    const fields = ['x', 'y', 'direction', 'magnitude', 'magnitude_in_pixels', ...OPTIONAL];
    if (!allowedKeys(args, fields) || !hasKeys(args, ['x', 'y', 'direction'])) return 'invalid';
    const x = readNormalized(args.x);
    const y = readNormalized(args.y);
    const fallback = name === 'scroll_at' ? 800 : 300;
    const magnitude =
      args.magnitude_in_pixels !== undefined
        ? readInt(args.magnitude_in_pixels, 0, 999)
        : args.magnitude !== undefined
          ? readInt(args.magnitude, 0, 999)
          : fallback;
    const delta = deltas(args.direction, magnitude ?? 0);
    if (x === null || y === null || magnitude === null || !delta) return 'invalid';
    return {
      kind: 'scroll',
      target: point(x, y, 'normalized-1000'),
      ...delta,
      unit: 'pixels',
    };
  }
  if (name === 'scroll_document') {
    if (!allowedKeys(args, ['direction', ...OPTIONAL]) || !hasKeys(args, ['direction'])) {
      return 'invalid';
    }
    const delta = deltas(args.direction, 1);
    if (!delta) return 'invalid';
    return { kind: 'scroll', target: null, ...delta, unit: 'notches' };
  }
  if (name === 'key_combination') {
    if (!allowedKeys(args, ['keys', ...OPTIONAL]) || typeof args.keys !== 'string')
      return 'invalid';
    const keys = splitChord(args.keys);
    if (!keys) return 'invalid';
    return { kind: 'key', keys };
  }
  if (name === 'press_key') {
    if (!allowedKeys(args, ['key', ...OPTIONAL])) return 'invalid';
    const key = readKeyName(args.key);
    if (!key) return 'invalid';
    return { kind: 'key', keys: [key] };
  }
  if (name === 'hotkey') {
    if (!allowedKeys(args, ['keys', ...OPTIONAL]) || !Array.isArray(args.keys)) return 'invalid';
    if (args.keys.length === 0 || args.keys.length > 8) return 'invalid';
    const keys: string[] = [];
    for (const key of args.keys) {
      const nameKey = readKeyName(key);
      if (!nameKey) return 'invalid';
      keys.push(nameKey);
    }
    return { kind: 'key', keys };
  }
  if (name === 'navigate') {
    if (!allowedKeys(args, ['url', ...OPTIONAL]) || !hasKeys(args, ['url'])) return 'invalid';
    const url = readUrl(args.url);
    if (!url) return 'invalid';
    return { kind: 'navigate', url };
  }
  if (name === 'take_screenshot') {
    if (!allowedKeys(args, [...OPTIONAL])) return 'invalid';
    return { kind: 'screenshot' };
  }
  return 'unsupported';
}

function parseNamed(name: unknown, args: unknown): ComputerAction | 'invalid' | 'unsupported' {
  if (typeof name !== 'string' || !isRecord(args)) return 'invalid';
  return parseCall(name, args);
}

function withUsage(
  actions: ComputerAction[],
  usage: NonNullable<ReturnType<typeof readUsage>>,
  prose: string[],
): ParseResult {
  return { ok: true, actions, usage, prose };
}

/** Gemini Interactions `function_call` steps and GenerateContent `functionCall` parts. */
export function parseGemini(value: unknown): ParseResult {
  if (!isRecord(value)) return invalid();
  const hasSteps = Array.isArray(value.steps);
  const hasCandidates = Array.isArray(value.candidates);
  if (hasSteps === hasCandidates) return invalid();
  if (hasSteps) {
    const usage = readUsage(
      value.usage,
      'total_input_tokens',
      'total_output_tokens',
      null,
      INTERACTION_USAGE,
    );
    if (!usage) return invalid();
    const steps = value.steps as unknown[];
    if (steps.length > 25) return invalid();
    const actions: ComputerAction[] = [];
    for (const step of steps) {
      if (!isRecord(step) || step.type !== 'function_call') return invalid();
      if (!allowedKeys(step, ['type', 'id', 'name', 'arguments', 'signature'])) return invalid();
      if (step.signature !== undefined && typeof step.signature !== 'string') return invalid();
      const parsed = parseNamed(step.name, step.arguments);
      if (parsed === 'invalid') return invalid();
      if (parsed === 'unsupported') return unsupported();
      actions.push(parsed);
    }
    return withUsage(actions, usage, []);
  }
  const usage = readUsage(
    value.usageMetadata,
    'promptTokenCount',
    'candidatesTokenCount',
    'totalTokenCount',
    GENERATE_USAGE,
  );
  if (!usage) return invalid();
  const candidates = value.candidates as unknown[];
  if (candidates.length !== 1 || !isRecord(candidates[0])) return invalid();
  const content = candidates[0].content;
  if (!isRecord(content) || !Array.isArray(content.parts)) return invalid();
  const actions: ComputerAction[] = [];
  const prose: string[] = [];
  for (const part of content.parts) {
    if (!isRecord(part)) return invalid();
    if (typeof part.text === 'string' && Object.keys(part).length === 1) {
      if (part.text.length > 8_000) return invalid();
      prose.push(part.text);
      continue;
    }
    const call = part.functionCall ?? part.function_call;
    if (!isRecord(call)) return invalid();
    const wrapperKeys = part.functionCall ? ['functionCall'] : ['function_call'];
    if (!allowedKeys(part, wrapperKeys)) return invalid();
    if (!allowedKeys(call, ['name', 'args', 'arguments'])) return invalid();
    const args = call.args ?? call.arguments;
    const parsed = parseNamed(call.name, args);
    if (parsed === 'invalid') return invalid();
    if (parsed === 'unsupported') return unsupported();
    actions.push(parsed);
  }
  const thoughts = isRecord(value.usageMetadata)
    ? readInt(value.usageMetadata.thoughtsTokenCount, 0, 10_000_000)
    : 0;
  if (
    value.usageMetadata &&
    isRecord(value.usageMetadata) &&
    value.usageMetadata.thoughtsTokenCount !== undefined &&
    thoughts === null
  ) {
    return invalid();
  }
  return withUsage(
    actions,
    { ...usage, outputTokens: usage.outputTokens + (thoughts ?? 0) },
    prose,
  );
}
