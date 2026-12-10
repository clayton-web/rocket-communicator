import type { ComputerAction, ParseResult, Target } from '../action.js';
import {
  allowedKeys,
  deltas,
  hasKeys,
  isRecord,
  point,
  readInt,
  readKeyName,
  readPixel,
  readText,
  readUrl,
  readUsage,
  splitChord,
} from '../read.js';

const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cost', 'cost_usd', 'total_cost'] as const;

function invalid(): ParseResult {
  return { ok: false, reason: 'AI_INVALID_OUTPUT' };
}

function unsupported(): ParseResult {
  return { ok: false, reason: 'AI_UNSUPPORTED_RESPONSE' };
}

function ref(value: unknown): string | null {
  if (typeof value !== 'string' || !/^ref_[A-Za-z0-9]{1,32}$/.test(value)) return null;
  return value;
}

function browserTarget(value: unknown): Target | 'invalid' {
  if (!isRecord(value) || !hasKeys(value, ['type'])) return 'invalid';
  if (value.type === 'coordinate') {
    if (!allowedKeys(value, ['type', 'x', 'y'])) return 'invalid';
    const x = readPixel(value.x);
    const y = readPixel(value.y);
    if (x === null || y === null) return 'invalid';
    return point(x, y, 'pixels');
  }
  if (value.type === 'ref') {
    if (!allowedKeys(value, ['type', 'ref'])) return 'invalid';
    const id = ref(value.ref);
    if (!id) return 'invalid';
    return { kind: 'ref', ref: id };
  }
  return 'invalid';
}

function clicksFor(name: string): 1 | 2 | 3 | null {
  if (name === 'left_click' || name === 'right_click' || name === 'middle_click') return 1;
  if (name === 'double_click') return 2;
  if (name === 'triple_click') return 3;
  return null;
}

function buttonFor(name: string): 'left' | 'right' | 'middle' {
  if (name === 'right_click') return 'right';
  if (name === 'middle_click') return 'middle';
  return 'left';
}

function parseComputerInput(
  name: string,
  input: Record<string, unknown>,
): ComputerAction | 'invalid' | 'unsupported' {
  const clicks = clicksFor(name);
  if (clicks) {
    if (!allowedKeys(input, ['coordinate', 'text'])) return 'invalid';
    if (!Array.isArray(input.coordinate) || input.coordinate.length !== 2) return 'invalid';
    const x = readPixel(input.coordinate[0]);
    const y = readPixel(input.coordinate[1]);
    if (x === null || y === null) return 'invalid';
    const modified =
      input.text === undefined ? false : readKeyName(input.text) !== null && input.text !== '';
    if (input.text !== undefined && !readKeyName(input.text)) return 'invalid';
    return {
      kind: 'click',
      target: point(x, y, 'pixels'),
      button: buttonFor(name),
      clicks,
      modified: Boolean(modified),
    };
  }
  if (name === 'type') {
    if (!allowedKeys(input, ['text']) || !hasKeys(input, ['text'])) return 'invalid';
    const text = readText(input.text);
    if (!text) return 'invalid';
    return { kind: 'type', text, target: null, submit: false, clear: false };
  }
  if (name === 'key') {
    if (!allowedKeys(input, ['text', 'repeat']) || !hasKeys(input, ['text'])) return 'invalid';
    if (input.repeat !== undefined && input.repeat !== 1) return 'unsupported';
    if (typeof input.text !== 'string') return 'invalid';
    const keys = splitChord(input.text);
    if (!keys) return 'invalid';
    return { kind: 'key', keys };
  }
  if (name === 'scroll') {
    if (!allowedKeys(input, ['coordinate', 'scroll_direction', 'scroll_amount', 'text'])) {
      return 'invalid';
    }
    if (input.text !== undefined) return 'unsupported';
    if (!Array.isArray(input.coordinate) || input.coordinate.length !== 2) return 'invalid';
    const x = readPixel(input.coordinate[0]);
    const y = readPixel(input.coordinate[1]);
    const amount = input.scroll_amount === undefined ? 3 : readInt(input.scroll_amount, 1, 100);
    const delta = deltas(input.scroll_direction, amount ?? 0);
    if (x === null || y === null || amount === null || !delta) return 'invalid';
    return { kind: 'scroll', target: point(x, y, 'pixels'), ...delta, unit: 'notches' };
  }
  if (name === 'screenshot') {
    if (!allowedKeys(input, [])) return 'invalid';
    return { kind: 'screenshot' };
  }
  return 'unsupported';
}

function parseBrowserInput(
  name: string,
  input: Record<string, unknown>,
): ComputerAction | 'invalid' | 'unsupported' {
  const clicks = clicksFor(name);
  if (clicks) {
    if (!allowedKeys(input, ['target', 'modifiers'])) return 'invalid';
    if (!hasKeys(input, ['target'])) return 'invalid';
    if (input.modifiers !== undefined) return 'unsupported';
    const target = browserTarget(input.target);
    if (target === 'invalid') return 'invalid';
    return { kind: 'click', target, button: buttonFor(name), clicks, modified: false };
  }
  if (name === 'type') {
    if (!allowedKeys(input, ['text']) || !hasKeys(input, ['text'])) return 'invalid';
    const text = readText(input.text);
    if (!text) return 'invalid';
    return { kind: 'type', text, target: null, submit: false, clear: false };
  }
  if (name === 'key') {
    if (!allowedKeys(input, ['text', 'repeat']) || !hasKeys(input, ['text'])) return 'invalid';
    if (input.repeat !== undefined && input.repeat !== 1) return 'unsupported';
    if (typeof input.text !== 'string') return 'invalid';
    const keys = input.text.includes(' ') ? null : splitChord(input.text);
    if (!keys) return 'unsupported';
    return { kind: 'key', keys };
  }
  if (name === 'scroll') {
    if (!allowedKeys(input, ['target', 'scroll_direction', 'scroll_amount'])) return 'invalid';
    const target = browserTarget(input.target);
    if (target === 'invalid' || target.kind === 'ref') return 'invalid';
    const amount = input.scroll_amount === undefined ? 3 : readInt(input.scroll_amount, 1, 10);
    const delta = deltas(input.scroll_direction, amount ?? 0);
    if (amount === null || !delta) return 'invalid';
    return { kind: 'scroll', target, ...delta, unit: 'notches' };
  }
  if (name === 'screenshot') {
    if (!allowedKeys(input, [])) return 'invalid';
    return { kind: 'screenshot' };
  }
  if (name === 'navigate') {
    if (!allowedKeys(input, ['url']) || !hasKeys(input, ['url'])) return 'invalid';
    const url = readUrl(input.url);
    if (!url) return 'invalid';
    return { kind: 'navigate', url };
  }
  return 'unsupported';
}

/** Anthropic Messages `computer_toolset_20260801` and `browser_toolset_20260801` tool_use blocks. */
export function parseAnthropic(value: unknown): ParseResult {
  if (!isRecord(value) || value.type !== 'message' || value.role !== 'assistant') return invalid();
  if (!Array.isArray(value.content)) return invalid();
  const usage = readUsage(value.usage, 'input_tokens', 'output_tokens', null, USAGE_KEYS);
  if (!usage) return invalid();
  const actions: ComputerAction[] = [];
  const prose: string[] = [];
  for (const block of value.content) {
    if (!isRecord(block) || typeof block.type !== 'string') return invalid();
    if (block.type === 'text') {
      if (!allowedKeys(block, ['type', 'text']) || typeof block.text !== 'string') return invalid();
      if (block.text.length > 8_000) return invalid();
      prose.push(block.text);
      continue;
    }
    if (block.type !== 'tool_use') return invalid();
    if (
      !allowedKeys(block, ['type', 'id', 'name', 'toolset_name', 'input']) ||
      !hasKeys(block, ['name', 'toolset_name', 'input'])
    ) {
      return invalid();
    }
    if (typeof block.name !== 'string' || !isRecord(block.input)) return invalid();
    const parsed =
      block.toolset_name === 'computer'
        ? parseComputerInput(block.name, block.input)
        : block.toolset_name === 'browser'
          ? parseBrowserInput(block.name, block.input)
          : 'invalid';
    if (parsed === 'invalid') return invalid();
    if (parsed === 'unsupported') return unsupported();
    actions.push(parsed);
  }
  return { ok: true, actions, usage, prose };
}
