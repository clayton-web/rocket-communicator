import { readCoreBridgeOrigin } from './gmail-bridge.js';

/** Upload only the JPEG captured by the local browser, never a model-supplied file or URL. */
export type ScreenshotBridge = (
  requestId: string,
  grant: string,
  base64: string,
  signal: AbortSignal,
) => Promise<boolean>;

export function readScreenshotBridge(
  env: Readonly<Record<string, string | undefined>>,
): ScreenshotBridge | undefined {
  const origin = readCoreBridgeOrigin(env);
  if (!origin) return undefined;
  return async (requestId, grant, base64, signal) => {
    const endpoint = new URL('/api/v1/internal/core/screenshot', origin);
    endpoint.searchParams.set('requestId', requestId);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + grant, 'Content-Type': 'image/jpeg' },
        body: Uint8Array.from(Buffer.from(base64, 'base64')),
        signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
        redirect: 'error',
      });
      return response.status === 201;
    } catch {
      return false;
    }
  };
}
