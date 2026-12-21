import type { RelayJobPayload } from './context';

/** Submits one relay job. The webhook key is held by the caller and never logged. */
export type RelayTransport = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ status: number; body: string }>;

export type SubmitOutcome =
  | { readonly kind: 'accepted'; readonly runUuid: string | null }
  | { readonly kind: 'rejected'; readonly status: number }
  /** Network failure or timeout: the run may or may not have started. Never resend automatically. */
  | { readonly kind: 'unknown'; readonly error: string };

export interface RelayEndpoint {
  readonly webhookUrl: string;
  readonly bearerKey: string;
}

/**
 * One POST per attempt. F-1 T8: identical POSTs start two runs, so this function
 * never retries. The caller records 'unknown' and waits for a callback or the timeout.
 */
export async function submitRelayJob(
  endpoint: RelayEndpoint,
  payload: RelayJobPayload,
  transport: RelayTransport,
): Promise<SubmitOutcome> {
  let res: { status: number; body: string };
  try {
    res = await transport(endpoint.webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + endpoint.bearerKey,
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return { kind: 'unknown', error: error instanceof Error ? error.message : String(error) };
  }
  if (res.status !== 200) return { kind: 'rejected', status: res.status };
  let runUuid: string | null = null;
  try {
    const parsed = JSON.parse(res.body) as { runUuid?: unknown };
    if (typeof parsed.runUuid === 'string') runUuid = parsed.runUuid;
  } catch {
    // 200 without JSON still means accepted.
  }
  return { kind: 'accepted', runUuid };
}
