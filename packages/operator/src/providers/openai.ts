import type { ComputerAction, ParseResult } from '../action.js';
import {
  allowedKeys,
  hasKeys,
  isRecord,
  point,
  readDelta,
  readKeyName,
  readPixel,
  readText,
  readUsage,
  splitChord,
} from '../read.js';

const USAGE_KEYS = [
  'input_tokens',
  'output_tokens',
  'total_tokens',
  'input_tokens_details',
  'output_tokens_details',
  'cost',
  'cost_usd',
  'total_cost',
] as const;

function invalid(): ParseResult {
  return { ok: false, reason: 'AI_INVALID_OUTPUT' };
}

function unsupported(): ParseResult {
  return { ok: false, reason: 'AI_UNSUPPORTED_RESPONSE' };
}

function modifier(value: unknown): boolean | null {
  if (value === undefined || value === null) return false;
  if (!Array.isArray(value)) return null;
  if (value.length > 8) return null;
  for (const key of value) {
    if (!readKeyName(key)) return null;
  }
  return value.length > 0;
}

function parseAction(value: unknown): ComputerAction | 'invalid' | 'unsupported' {
  if (!isRecord(value) || typeof value.type !== 'string') return 'invalid';
  if (value.type === 'click') {
    if (!allowedKeys(value, ['type', 'button', 'x', 'y', 'keys'])) return 'invalid';
    if (!hasKeys(value, ['type', 'button', 'x', 'y'])) return 'invalid';
    if (value.button !== 'left' && value.button !== 'right' && value.button !== 'middle') {
      return 'unsupported';
    }
    const x = readPixel(value.x);
    const y = readPixel(value.y);
    const modified = modifier(value.keys);
    if (x === null || y === null || modified === null) return 'invalid';
    return {
      kind: 'click',
      target: point(x, y, 'pixels'),
      button: value.button,
      clicks: 1,
      modified,
    };
  }
  if (value.type === 'double_click') {
    if (!allowedKeys(value, ['type', 'x', 'y', 'keys'])) return 'invalid';
    if (!hasKeys(value, ['type', 'x', 'y'])) return 'invalid';
    const x = readPixel(value.x);
    const y = readPixel(value.y);
    const modified = modifier(value.keys);
    if (x === null || y === null || modified === null) return 'invalid';
    return {
      kind: 'click',
      target: point(x, y, 'pixels'),
      button: 'left',
      clicks: 2,
      modified,
    };
  }
  if (value.type === 'type') {
    if (!allowedKeys(value, ['type', 'text']) || !hasKeys(value, ['text'])) return 'invalid';
    const text = readText(value.text);
    if (!text) return 'invalid';
    return { kind: 'type', text, target: null, submit: false, clear: false };
  }
  if (value.type === 'scroll') {
    if (!allowedKeys(value, ['type', 'x', 'y', 'scroll_x', 'scroll_y', 'keys'])) return 'invalid';
    if (!hasKeys(value, ['x', 'y', 'scroll_x', 'scroll_y'])) return 'invalid';
    const modified = modifier(value.keys);
    const x = readPixel(value.x);
    const y = readPixel(value.y);
    const dx = readDelta(value.scroll_x);
    const dy = readDelta(value.scroll_y);
    if (x === null || y === null || dx === null || dy === null || modified === null) {
      return 'invalid';
    }
    if (modified) return 'unsupported';
    return { kind: 'scroll', target: point(x, y, 'pixels'), dx, dy, unit: 'pixels' };
  }
  if (value.type === 'keypress') {
    if (!allowedKeys(value, ['type', 'keys']) || !Array.isArray(value.keys)) return 'invalid';
    if (value.keys.length === 0 || value.keys.length > 8) return 'invalid';
    const keys: string[] = [];
    for (const key of value.keys) {
      const chord = typeof key === 'string' ? splitChord(key) : null;
      if (!chord) return 'invalid';
      keys.push(...chord);
    }
    if (keys.length === 0 || keys.length > 8) return 'invalid';
    return { kind: 'key', keys };
  }
  if (value.type === 'screenshot') {
    if (!allowedKeys(value, ['type'])) return 'invalid';
    return { kind: 'screenshot' };
  }
  if (
    value.type === 'move' ||
    value.type === 'drag' ||
    value.type === 'wait' ||
    value.type === 'navigate'
  ) {
    return 'unsupported';
  }
  return 'invalid';
}

function parseCall(value: unknown): ComputerAction[] | 'invalid' | 'unsupported' | 'safety-check' {
  if (!isRecord(value)) return 'invalid';
  if (value.type !== 'computer_call') return 'invalid';
  if (
    !allowedKeys(value, [
      'type',
      'id',
      'call_id',
      'actions',
      'action',
      'status',
      'pending_safety_checks',
    ])
  ) {
    return 'invalid';
  }
  if (
    typeof value.call_id !== 'string' ||
    value.call_id.length === 0 ||
    value.call_id.length > 128
  ) {
    return 'invalid';
  }
  if (value.status !== 'completed') return 'unsupported';
  if (!Array.isArray(value.pending_safety_checks)) return 'invalid';
  if (value.pending_safety_checks.length > 0) return 'safety-check';
  if (value.action !== undefined && value.actions !== undefined) return 'invalid';
  const list = value.actions ?? (value.action === undefined ? undefined : [value.action]);
  if (!Array.isArray(list) || list.length === 0 || list.length > 25) return 'invalid';
  const actions: ComputerAction[] = [];
  for (const item of list) {
    const parsed = parseAction(item);
    if (parsed === 'invalid' || parsed === 'unsupported') return parsed;
    actions.push(parsed);
  }
  return actions;
}

/** OpenAI Responses `computer_call` items. There is no navigate action on this tool. */
export function parseOpenAi(value: unknown): ParseResult {
  if (!isRecord(value) || !Array.isArray(value.output)) return invalid();
  const usage = readUsage(value.usage, 'input_tokens', 'output_tokens', 'total_tokens', USAGE_KEYS);
  if (!usage) return invalid();
  if (value.output.length === 0 || value.output.length > 8) return invalid();
  const actions: ComputerAction[] = [];
  const prose: string[] = [];
  let sawCall = false;
  for (const item of value.output) {
    if (!isRecord(item) || typeof item.type !== 'string') return invalid();
    if (item.type === 'message') {
      const text = messageProse(item);
      if (!text) return invalid();
      prose.push(...text);
      continue;
    }
    if (item.type !== 'computer_call') return invalid();
    const parsed = parseCall(item);
    if (parsed === 'safety-check') return { ok: false, reason: 'safety-check' };
    if (parsed === 'invalid') return invalid();
    if (parsed === 'unsupported') return unsupported();
    sawCall = true;
    actions.push(...parsed);
  }
  if (!sawCall && actions.length === 0) {
    return { ok: true, actions: [], usage, prose };
  }
  if (!sawCall) return invalid();
  return { ok: true, actions, usage, prose };
}

function messageProse(item: Record<string, unknown>): string[] | null {
  if (item.content === undefined || item.content === null) return [];
  if (typeof item.content === 'string') {
    return item.content.length > 8_000 ? null : [item.content];
  }
  if (!Array.isArray(item.content)) return null;
  const prose: string[] = [];
  for (const part of item.content) {
    if (!isRecord(part)) return null;
    if (part.text === undefined) continue;
    if (typeof part.text !== 'string' || part.text.length > 8_000) return null;
    prose.push(part.text);
  }
  return prose;
}
