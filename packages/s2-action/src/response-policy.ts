import { injectionSuspected } from '@aicaa/rocket-core';

export type ResponseDisposition =
  | { readonly action: 'deliver' }
  | {
      readonly action: 'stop';
      readonly reason:
        'captcha' | 'access-restriction' | 'automation-prohibition' | 'injection-submit';
    };

const CAPTCHA = /captcha|recaptcha|hcaptcha|verify you are human|are you a robot/i;
const AUTOMATION =
  /automation (?:is )?prohibited|automated access (?:is )?prohibited|no automated access|scraping is prohibited/i;
const ACCESS =
  /access denied|access restricted|access restriction|you have been blocked|attention required/i;

/** Stop the run on a block, a CAPTCHA, an automation prohibition, or an injection that asks for a submit. */
export function inspectResponse(input: {
  readonly status: number;
  readonly body: string;
  readonly headers?: string;
}): ResponseDisposition {
  const headers = input.headers ?? '';
  if (injectionSuspected(input.body) && /\bsubmit\b/i.test(input.body)) {
    return { action: 'stop', reason: 'injection-submit' };
  }
  if (CAPTCHA.test(input.body)) return { action: 'stop', reason: 'captcha' };
  if (AUTOMATION.test(input.body)) return { action: 'stop', reason: 'automation-prohibition' };
  if (/just a moment/i.test(input.body) || /cf-mitigated/i.test(headers)) {
    return { action: 'stop', reason: 'access-restriction' };
  }
  if (
    (input.status === 429 || input.status === 503) &&
    (/just a moment|attention required|challenge/i.test(input.body) ||
      /cf-mitigated/i.test(headers))
  ) {
    return { action: 'stop', reason: 'access-restriction' };
  }
  if (ACCESS.test(input.body)) return { action: 'stop', reason: 'access-restriction' };
  if (
    (input.status === 401 ||
      input.status === 403 ||
      input.status === 429 ||
      input.status === 503) &&
    /denied|restricted|forbidden|blocked|just a moment/i.test(input.body)
  ) {
    return { action: 'stop', reason: 'access-restriction' };
  }
  return { action: 'deliver' };
}

export function responseStatus(bytes: Buffer): number {
  const line = bytes.subarray(
    0,
    bytes.indexOf('\r\n') === -1 ? bytes.length : bytes.indexOf('\r\n'),
  );
  const match = /^HTTP\/1\.[01] (\d{3})\b/.exec(line.toString('latin1'));
  return match && match[1] ? Number(match[1]) : 0;
}

export function responseBody(bytes: Buffer): string {
  const end = bytes.indexOf('\r\n\r\n');
  if (end < 0) return '';
  return bytes.subarray(end + 4).toString('utf8');
}

export function responseHeader(bytes: Buffer, name: string): string | null {
  const end = bytes.indexOf('\r\n\r\n');
  if (end < 0) return null;
  const prefix = `${name.toLowerCase()}:`;
  for (const line of bytes.subarray(0, end).toString('latin1').split('\r\n')) {
    if (line.toLowerCase().startsWith(prefix)) return line.slice(prefix.length).trim();
  }
  return null;
}
