// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  buildGmailSyncFailureLogPayload,
  GMAIL_SYNC_FAILURE_EVENT,
  logGmailSyncFailure,
} from '@/lib/gmail/sync-diagnostics';

function prismaShapedError(code: string, message: string): Error {
  const error = new Error(message);
  error.name = 'PrismaClientKnownRequestError';
  Object.assign(error, { code, clientVersion: '6.19.3' });
  return error;
}

describe('Gmail sync failure diagnostics', () => {
  const leaky =
    'Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction. The timeout for this transaction was 5000 ms, however 6123 ms passed since the start of the transaction. SELECT * FROM inbox; postgresql://owner:secret@db/app token=ya29.access subject=Lease renewal sender@example.com';

  it('records stage, sanitized class, and Prisma code without leaking content', () => {
    const error = prismaShapedError('P2028', leaky);
    Object.defineProperty(error, 'prismaTransactionDurationMs', {
      value: 5016,
      enumerable: false,
    });

    const payload = buildGmailSyncFailureLogPayload(error, {
      requestId: 'req_gmail_diag',
      trigger: 'cron',
      stage: 'persist_history_page',
      syncErrorCode: 'database_failure',
      retryable: true,
    });

    expect(payload).toMatchObject({
      event: GMAIL_SYNC_FAILURE_EVENT,
      requestId: 'req_gmail_diag',
      trigger: 'cron',
      stage: 'persist_history_page',
      syncErrorCode: 'database_failure',
      retryable: true,
      errorClass: 'PrismaClientKnownRequestError',
      errorCode: 'P2028',
      prismaTransactionErrorKind: 'timeout',
      prismaTransactionDurationMs: 5016,
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toMatch(
      /postgres:\/\/|postgresql:\/\/|SELECT |ya29|Lease renewal|sender@example.com|secret|5000 ms|6123/i,
    );
    expect(payload).not.toHaveProperty('message');
    expect(payload).not.toHaveProperty('stack');
  });

  it('emits always-on JSON even when gated database diagnostics are off', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const error = prismaShapedError('P2028', leaky);
    logGmailSyncFailure(error, {
      requestId: 'req_gmail_diag_emit',
      trigger: 'cron',
      stage: 'persist_history_page',
      syncErrorCode: 'database_failure',
      retryable: true,
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0]?.[0]);
    expect(line).toContain(GMAIL_SYNC_FAILURE_EVENT);
    expect(line).toContain('P2028');
    expect(line).not.toMatch(/ya29|Lease renewal|sender@example.com|SELECT /i);
    spy.mockRestore();
  });

  it('drops unrecognized error codes rather than logging raw values', () => {
    const error = prismaShapedError('mailbox_owner@example.com', leaky);
    const payload = buildGmailSyncFailureLogPayload(error, {
      stage: 'persist_history_page',
      syncErrorCode: 'database_failure',
      retryable: true,
    });
    expect(payload.errorCode).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain('mailbox_owner@example.com');
  });
});
