import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The live runner's hard limits, against a local mock provider only (no key, no network).
 * Every attempt counts, including 4xx responses and reruns against the same results dir.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.join(here, '..', 'compare', 'live-runner.mjs');

let server: Server;
let port = 0;
let hits: string[] = [];
let mode: 'ok' | '400' = 'ok';

function requestsFile(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'cq-runner-req-')), 'requests.json');
  const v2 = {
    model: 'gpt-6.2-sol',
    instructions: 'You are Rocket.',
    input: [{ role: 'user', content: 'plain question' }],
    tools: [{ type: 'function', name: 'read_page', parameters: { type: 'object' } }],
    tool_choice: 'auto',
    reasoning: { effort: 'medium' },
    max_output_tokens: 6144,
    store: false,
  };
  const legacy = {
    model: 'gpt-6.2-sol',
    max_completion_tokens: 4096,
    reasoning_effort: 'low',
    messages: [{ role: 'user', content: 'plain question' }],
  };
  writeFileSync(
    file,
    JSON.stringify({
      requests: ['a', 'b', 'c', 'd'].map((id) => ({
        scenario: id,
        category: 'general',
        title: id,
        message: 'plain question',
        legacy,
        v2,
      })),
    }),
  );
  return file;
}

function run(
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [runner, ...args], {
      env: {
        PATH: process.env.PATH ?? '',
        OPENAI_API_KEY: 'mock-key',
        OPENAI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        CONVERSATION_COMPARE_ALLOW_HTTP_MOCK: '1',
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += String(chunk)));
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += String(chunk)));
    request.on('end', () => {
      hits.push(request.url ?? '');
      response.setHeader('content-type', 'application/json');
      if (request.url?.endsWith('/chat/completions')) {
        response.end(
          JSON.stringify({
            choices: [{ message: { content: '{"type":"answer","text":"legacy"}' } }],
            usage: { prompt_tokens: 300, completion_tokens: 100 },
          }),
        );
        return;
      }
      if (mode === '400') {
        response.statusCode = 400;
        response.end(JSON.stringify({ error: { type: 'invalid_request_error' } }));
        return;
      }
      void body;
      response.end(
        JSON.stringify({
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'mock answer' }] }],
          usage: { input_tokens: 600, output_tokens: 200 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('live runner hard limits (mock provider)', () => {
  it('requires both caps before any call', async () => {
    hits = [];
    const dir = mkdtempSync(path.join(tmpdir(), 'cq-runner-'));
    const result = await run([requestsFile(), path.join(dir, 'out')], {});
    expect(result.code).toBe(2);
    expect(hits).toHaveLength(0);
  });

  it('stops at the request cap, counts every attempt, and keeps counting on a rerun', async () => {
    hits = [];
    mode = 'ok';
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'cq-runner-')), 'out');
    const env = { CONVERSATION_COMPARE_MAX_REQUESTS: '5', CONVERSATION_COMPARE_BUDGET_USD: '1' };
    const first = await run([requestsFile(), dir], env);
    expect(first.code).toBe(4);
    expect(first.stdout).toContain('stopped: request-cap');
    expect(hits).toHaveLength(5);
    const ledger = JSON.parse(readFileSync(path.join(dir, 'ledger.json'), 'utf8'));
    expect(ledger.attempts).toBe(5);
    expect(readFileSync(path.join(dir, 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(
      5,
    );
    const rerun = await run([requestsFile(), dir], env);
    expect(rerun.code).toBe(4);
    expect(hits).toHaveLength(5);
  });

  it('counts 4xx responses toward the request cap', async () => {
    hits = [];
    mode = '400';
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'cq-runner-')), 'out');
    const result = await run([requestsFile(), dir, '--v2-only'], {
      CONVERSATION_COMPARE_MAX_REQUESTS: '3',
      CONVERSATION_COMPARE_BUDGET_USD: '1',
    });
    mode = 'ok';
    expect(result.code).toBe(4);
    expect(hits).toHaveLength(3);
    const ledger = JSON.parse(readFileSync(path.join(dir, 'ledger.json'), 'utf8'));
    expect(ledger.attempts).toBe(3);
    expect(ledger.spentUsd).toBe(0);
  });

  it('stops before a call whose worst case would exceed the spend cap', async () => {
    hits = [];
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'cq-runner-')), 'out');
    const result = await run([requestsFile(), dir], {
      CONVERSATION_COMPARE_MAX_REQUESTS: '50',
      CONVERSATION_COMPARE_BUDGET_USD: '0.005',
    });
    expect(result.code).toBe(4);
    expect(result.stdout).toContain('stopped: spend-cap');
    expect(hits).toHaveLength(0);
  });

  it('refuses to start when the results directory is not writable', async () => {
    hits = [];
    const parent = mkdtempSync(path.join(tmpdir(), 'cq-runner-ro-'));
    chmodSync(parent, 0o555);
    try {
      const result = await run([requestsFile(), path.join(parent, 'out')], {
        CONVERSATION_COMPARE_MAX_REQUESTS: '50',
        CONVERSATION_COMPARE_BUDGET_USD: '1',
      });
      expect(result.code).toBe(3);
      expect(result.stderr).toContain('not writable');
      expect(hits).toHaveLength(0);
      expect(existsSync(path.join(parent, 'out'))).toBe(false);
    } finally {
      chmodSync(parent, 0o755);
    }
  });

  it('refuses to continue when the caps differ from the ledger', async () => {
    hits = [];
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'cq-runner-')), 'out');
    mkdirSync(dir, { recursive: true });
    await run([requestsFile(), dir], {
      CONVERSATION_COMPARE_MAX_REQUESTS: '1',
      CONVERSATION_COMPARE_BUDGET_USD: '1',
    });
    const before = hits.length;
    const result = await run([requestsFile(), dir], {
      CONVERSATION_COMPARE_MAX_REQUESTS: '10',
      CONVERSATION_COMPARE_BUDGET_USD: '1',
    });
    expect(result.code).toBe(3);
    expect(hits.length).toBe(before);
  });
});
