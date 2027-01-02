import { readCoreBridgeOrigin } from './gmail-bridge.js';

/** Upload only bytes captured by the local browser, never a model-supplied file or URL. */
export type ScreenshotBridge = (
  requestId: string,
  grant: string,
  base64: string,
  signal: AbortSignal,
  pdfName?: string,
) => Promise<boolean | string>;

export function readScreenshotBridge(
  env: Readonly<Record<string, string | undefined>>,
): ScreenshotBridge | undefined {
  const origin = readCoreBridgeOrigin(env);
  if (!origin) return undefined;
  return async (requestId, grant, base64, signal, pdfName) => {
    const endpoint = new URL('/api/v1/internal/core/screenshot', origin);
    endpoint.searchParams.set('requestId', requestId);
    if (pdfName) {
      endpoint.searchParams.set('kind', 'pdf');
    }
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + grant,
          'Content-Type': pdfName ? 'application/pdf' : 'image/jpeg',
          ...(pdfName ? { 'X-Rocket-File-Name': encodeURIComponent(pdfName) } : {}),
        },
        body: Uint8Array.from(Buffer.from(base64, 'base64')),
        signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
        redirect: 'error',
      });
      if (response.status !== 201) return false;
      if (!pdfName) return true;
      const result = (await response.json()) as { attachmentId?: unknown };
      return typeof result.attachmentId === 'string' &&
        /^att_[0-9a-f]{32}$/.test(result.attachmentId)
        ? result.attachmentId
        : false;
    } catch {
      return false;
    }
  };
}
