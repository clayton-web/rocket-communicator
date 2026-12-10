import { hostFromUrl } from './binding.js';
import { gateForwardHeaders } from './headers.js';
import { serializeRequest, type ParsedRequest } from './http-message.js';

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
