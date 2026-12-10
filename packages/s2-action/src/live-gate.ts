import { hostFromUrl } from './binding.js';
import { gateForwardHeaders } from './headers.js';
import { serializeRequest, type ParsedRequest } from './http-message.js';

/** Only an absolute http(s) request target is a live hop. A query that contains :// is not. */
export function isLiveHttpTarget(target: string): boolean {
  return /^https?:\/\//i.test(target);
}

/** Origin-form bytes the gate hands to the bridge. The body is copied, not rebuilt. */
export function buildLivePayload(request: ParsedRequest, url: string): Buffer {
  const parsed = new URL(url);
  return serializeRequest({
    method: request.method,
    target: `${parsed.pathname}${parsed.search}`,
    headers: gateForwardHeaders(request.headers, hostFromUrl(url)),
    body: request.body,
  });
}
