// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { buildGmailSyncFailureLogPayload, logGmailSyncFailure } from '@/lib/gmail/sync-diagnostics';
import { classifyGmailHttpError, GmailSyncError } from '@/lib/gmail/sync-errors';

const LEAKY_BODY_MARKERS = [
  'ya29.access_token_secret',
  'owner@example.com',
  'User Rate Limit Exceeded. Retry after 12s',
  'mailbox content: Lease renewal',
  'Bearer secret-token',
];

function gmailErrorBody(input: { reason?: string; status?: string; message?: string }): string {
  return JSON.stringify({
    error: {
      code: 403,
      message: input.message ?? 'User Rate Limit Exceeded. Retry after 12s',
      errors: input.reason
        ? [
            {
              message: input.message ?? 'User Rate Limit Exceeded. Retry after 12s',
              domain: 'usageLimits',
              reason: input.reason,
            },
          ]
        : undefined,
      status: input.status,
    },
    access_token: 'ya29.access_token_secret',
    email: 'owner@example.com',
    snippet: 'mailbox content: Lease renewal',
    authorization: 'Bearer secret-token',
  });
}

function expectNoBodyLeak(error: GmailSyncError, bodyText: string): void {
  if (bodyText.length > 0) {
    expect(error.message).not.toContain(bodyText);
  }
  for (const marker of LEAKY_BODY_MARKERS) {
    expect(error.message).not.toContain(marker);
    expect(JSON.stringify({ ...error, message: error.message })).not.toContain(marker);
  }
  expect(error.message).not.toMatch(/ya29|owner@example.com|Lease renewal|Bearer /i);
}

describe('Gmail HTTP error classification', () => {
  it.each([
    'userRateLimitExceeded',
    'rateLimitExceeded',
    'dailyLimitExceeded',
    'quotaExceeded',
    'sharingRateLimitExceeded',
  ] as const)('classifies HTTP 403 with %s as retryable rate_limited', (reason) => {
    const bodyText = gmailErrorBody({ reason, status: 'PERMISSION_DENIED' });
    const classified = classifyGmailHttpError(403, bodyText);

    expect(classified).toBeInstanceOf(GmailSyncError);
    expect(classified.code).toBe('rate_limited');
    expect(classified.retryable).toBe(true);
    expect(classified.httpStatus).toBe(403);
    expect(classified.googleReason).toBe(reason);
    expectNoBodyLeak(classified, bodyText);
  });

  it('classifies HTTP 403 with RESOURCE_EXHAUSTED as retryable rate_limited', () => {
    const bodyText = gmailErrorBody({ status: 'RESOURCE_EXHAUSTED' });
    const classified = classifyGmailHttpError(403, bodyText);

    expect(classified.code).toBe('rate_limited');
    expect(classified.retryable).toBe(true);
    expect(classified.httpStatus).toBe(403);
    expect(classified.googleReason).toBe('RESOURCE_EXHAUSTED');
    expectNoBodyLeak(classified, bodyText);
  });

  it.each(['insufficientPermissions', 'authError', 'forbidden'] as const)(
    'classifies HTTP 403 with %s as non-retryable needs_reauth',
    (reason) => {
      const bodyText = gmailErrorBody({
        reason,
        status: 'PERMISSION_DENIED',
        message:
          'Insufficient Permission: mailbox owner@example.com token=ya29.access_token_secret',
      });
      const classified = classifyGmailHttpError(403, bodyText);

      expect(classified.code).toBe('needs_reauth');
      expect(classified.retryable).toBe(false);
      expect(classified.httpStatus).toBe(403);
      expect(classified.googleReason).toBe(reason);
      expect(classified.message).toBe('Gmail authorization is no longer valid.');
      expectNoBodyLeak(classified, bodyText);
    },
  );

  it('classifies non-JSON and generic HTTP 403 as needs_reauth', () => {
    for (const bodyText of [
      'forbidden ya29.access_token_secret owner@example.com',
      '{not-json',
      '',
      JSON.stringify({ error: { message: 'Forbidden for owner@example.com' } }),
    ]) {
      const classified = classifyGmailHttpError(403, bodyText);
      expect(classified.code).toBe('needs_reauth');
      expect(classified.retryable).toBe(false);
      expect(classified.httpStatus).toBe(403);
      expect(classified.message).toBe('Gmail authorization is no longer valid.');
      expect(classified.message).not.toContain(bodyText || 'never-empty');
      expect(classified.message).not.toMatch(/ya29|owner@example.com/i);
    }
  });

  it('keeps HTTP 401 as needs_reauth even when the body mentions a rate limit', () => {
    const bodyText = gmailErrorBody({
      reason: 'userRateLimitExceeded',
      status: 'RESOURCE_EXHAUSTED',
    });
    const classified = classifyGmailHttpError(401, bodyText);

    expect(classified.code).toBe('needs_reauth');
    expect(classified.retryable).toBe(false);
    expect(classified.httpStatus).toBe(401);
    expectNoBodyLeak(classified, bodyText);
  });

  it('keeps HTTP 429 as retryable rate_limited', () => {
    const bodyText = 'slow down ya29.access_token_secret owner@example.com';
    const classified = classifyGmailHttpError(429, bodyText);

    expect(classified.code).toBe('rate_limited');
    expect(classified.retryable).toBe(true);
    expect(classified.httpStatus).toBe(429);
    expect(classified.message).toBe('Gmail rate limit exceeded.');
    expect(classified.message).not.toContain(bodyText);
    expect(classified.message).not.toMatch(/ya29|owner@example.com/i);
  });

  it('never copies an unallowlisted Google reason into the error or logs', () => {
    const bodyText = JSON.stringify({
      error: {
        errors: [{ reason: 'owner@example.com ya29.access_token_secret' }],
        status: 'mailbox content: Lease renewal',
        message: 'User Rate Limit Exceeded. Retry after 12s',
      },
    });
    const classified = classifyGmailHttpError(403, bodyText);
    expect(classified.code).toBe('needs_reauth');
    expect(classified.googleReason).toBeUndefined();
    expectNoBodyLeak(classified, bodyText);

    const payload = buildGmailSyncFailureLogPayload(classified, {
      requestId: 'req_gmail_403_reason',
      trigger: 'cron',
      stage: 'get_message',
      syncErrorCode: classified.code,
      retryable: classified.retryable,
    });
    const serialized = JSON.stringify(payload);
    expect(payload.httpStatus).toBe(403);
    expect(payload.googleReason).toBeUndefined();
    expect(serialized).not.toContain(bodyText);
    for (const marker of LEAKY_BODY_MARKERS) {
      expect(serialized).not.toContain(marker);
    }
  });

  it('logs safe httpStatus and googleReason without leaking bodyText', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bodyText = gmailErrorBody({
      reason: 'userRateLimitExceeded',
      status: 'RESOURCE_EXHAUSTED',
    });
    const classified = classifyGmailHttpError(403, bodyText);

    const payload = logGmailSyncFailure(classified, {
      requestId: 'req_gmail_403_rate',
      trigger: 'cron',
      stage: 'get_message',
      syncErrorCode: classified.code,
      retryable: classified.retryable,
    });

    expect(payload).toMatchObject({
      stage: 'get_message',
      syncErrorCode: 'rate_limited',
      retryable: true,
      httpStatus: 403,
      googleReason: 'userRateLimitExceeded',
    });
    const line = String(spy.mock.calls[0]?.[0]);
    expect(line).toContain('gmail_sync_failure');
    expect(line).toContain('"httpStatus":403');
    expect(line).toContain('userRateLimitExceeded');
    expect(line).not.toContain(bodyText);
    for (const marker of LEAKY_BODY_MARKERS) {
      expect(line).not.toContain(marker);
    }
    spy.mockRestore();
  });
});
