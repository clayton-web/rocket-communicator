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
  readUrl,
  readUsage,
} from '../read.js';

const USAGE_KEYS = [
  'prompt_tokens',
  'completion_tokens',
  'total_tokens',
  'cost',
  'cost_usd',
  'total_cost',
] as const;

/**
 * Function tools Rocket defines for Grok. Grok has no native computer-use tool.
 * `additionalProperties` is false: a model field cannot classify or approve an action.
 */
export const GROK_COMPUTER_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'computer_click',
      description: 'Click a pixel in the sandboxed browser.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['x', 'y'],
        properties: {
          x: { type: 'integer' },
          y: { type: 'integer' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_type',
      description: 'Type text at the focused field, or at a pixel when x and y are set.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: {
          text: { type: 'string' },
          x: { type: 'integer' },
          y: { type: 'integer' },
          submit: { type: 'boolean' },
          clear: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_scroll',
      description: 'Scroll at a pixel by dx and dy.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['x', 'y', 'dx', 'dy'],
        properties: {
          x: { type: 'integer' },
          y: { type: 'integer' },
          dx: { type: 'integer' },
          dy: { type: 'integer' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_key',
      description: 'Press a key chord.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['keys'],
        properties: { keys: { type: 'array', items: { type: 'string' } } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_navigate',
      description: 'Navigate the sandboxed browser to an http or https URL.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['url'],
        properties: { url: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'computer_screenshot',
      description: 'Capture the sandboxed browser viewport.',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
    },
  },
] as const;

function invalid(): ParseResult {
  return { ok: false, reason: 'AI_INVALID_OUTPUT' };
}

function unsupported(): ParseResult {
  return { ok: false, reason: 'AI_UNSUPPORTED_RESPONSE' };
}

function parseArguments(
  name: string,
  args: Record<string, unknown>,
): ComputerAction | 'invalid' | 'unsupported' {
  if (name === 'computer_click') {
    if (!allowedKeys(args, ['x', 'y', 'button']) || !hasKeys(args, ['x', 'y'])) return 'invalid';
    const x = readPixel(args.x);
    const y = readPixel(args.y);
    if (x === null || y === null) return 'invalid';
    const button = args.button === undefined ? 'left' : args.button;
    if (button !== 'left' && button !== 'right' && button !== 'middle') return 'invalid';
    return { kind: 'click', target: point(x, y, 'pixels'), button, clicks: 1, modified: false };
  }
  if (name === 'computer_type') {
    if (!allowedKeys(args, ['text', 'x', 'y', 'submit', 'clear']) || !hasKeys(args, ['text'])) {
      return 'invalid';
    }
    const text = readText(args.text);
    if (!text) return 'invalid';
    if (args.submit !== undefined && typeof args.submit !== 'boolean') return 'invalid';
    if (args.clear !== undefined && typeof args.clear !== 'boolean') return 'invalid';
    let target = null;
    if (args.x !== undefined || args.y !== undefined) {
      const x = readPixel(args.x);
      const y = readPixel(args.y);
      if (x === null || y === null) return 'invalid';
      target = point(x, y, 'pixels');
    }
    return {
      kind: 'type',
      text,
      target,
      submit: args.submit === true,
      clear: args.clear === true,
    };
  }
  if (name === 'computer_scroll') {
    if (!allowedKeys(args, ['x', 'y', 'dx', 'dy']) || !hasKeys(args, ['x', 'y', 'dx', 'dy'])) {
      return 'invalid';
    }
    const x = readPixel(args.x);
    const y = readPixel(args.y);
    const dx = readDelta(args.dx);
    const dy = readDelta(args.dy);
    if (x === null || y === null || dx === null || dy === null) return 'invalid';
    return { kind: 'scroll', target: point(x, y, 'pixels'), dx, dy, unit: 'pixels' };
  }
  if (name === 'computer_key') {
    if (!allowedKeys(args, ['keys']) || !Array.isArray(args.keys)) return 'invalid';
    if (args.keys.length === 0 || args.keys.length > 8) return 'invalid';
    const keys: string[] = [];
    for (const key of args.keys) {
      const nameKey = readKeyName(key);
      if (!nameKey) return 'invalid';
      keys.push(nameKey);
    }
    return { kind: 'key', keys };
  }
  if (name === 'computer_navigate') {
    if (!allowedKeys(args, ['url'])) return 'invalid';
    const url = readUrl(args.url);
    if (!url) return 'invalid';
    return { kind: 'navigate', url };
  }
  if (name === 'computer_screenshot') {
    if (!allowedKeys(args, [])) return 'invalid';
    return { kind: 'screenshot' };
  }
  return 'unsupported';
}

/** xAI chat-completions `tool_calls`. Arguments stay a JSON string, as documented. */
export function parseGrok(value: unknown): ParseResult {
  if (!isRecord(value) || !Array.isArray(value.choices) || value.choices.length !== 1) {
    return invalid();
  }
  const usage = readUsage(
    value.usage,
    'prompt_tokens',
    'completion_tokens',
    'total_tokens',
    USAGE_KEYS,
  );
  if (!usage) return invalid();
  const choice = value.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) return invalid();
  const message = choice.message;
  if (message.role !== 'assistant') return invalid();
  if (!allowedKeys(message, ['role', 'content', 'tool_calls'])) return invalid();
  const prose: string[] = [];
  if (typeof message.content === 'string') {
    if (message.content.length > 8_000) return invalid();
    if (message.content.length > 0) prose.push(message.content);
  } else if (message.content !== null && message.content !== undefined) {
    return invalid();
  }
  const calls = message.tool_calls;
  if (calls === undefined) {
    if (choice.finish_reason !== 'stop') return invalid();
    return { ok: true, actions: [], usage, prose };
  }
  if (!Array.isArray(calls) || choice.finish_reason !== 'tool_calls') return invalid();
  if (calls.length === 0 || calls.length > 25) return invalid();
  const actions: ComputerAction[] = [];
  for (const call of calls) {
    if (!isRecord(call) || call.type !== 'function') return invalid();
    if (!allowedKeys(call, ['id', 'type', 'function']) || !isRecord(call.function))
      return invalid();
    if (typeof call.id !== 'string' || call.id.length === 0 || call.id.length > 128)
      return invalid();
    const fn = call.function;
    if (!allowedKeys(fn, ['name', 'arguments']) || typeof fn.name !== 'string') return invalid();
    if (typeof fn.arguments !== 'string') return invalid();
    let args: unknown;
    try {
      args = JSON.parse(fn.arguments);
    } catch {
      return invalid();
    }
    if (!isRecord(args)) return invalid();
    const parsed = parseArguments(fn.name, args);
    if (parsed === 'invalid') return invalid();
    if (parsed === 'unsupported') return unsupported();
    actions.push(parsed);
  }
  return { ok: true, actions, usage, prose };
}
