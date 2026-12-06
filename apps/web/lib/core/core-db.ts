import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { resolveTracedRuntimePath } from '@/lib/db/db-runtime-entry';

/**
 * Core persistence is loaded from the built package index by file URL.
 * A static or analyzable import from `@aicaa/db` does not survive the web server bundle.
 * Tests inject the module because Vitest cannot run that file-URL import.
 */
const importByFileUrl = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<typeof import('@aicaa/db')>;

export type CoreIndex = Awaited<ReturnType<typeof importByFileUrl>>;

let loaded: Promise<CoreIndex> | undefined;
let injected: CoreIndex | undefined;

export function setCoreIndexForTests(index: CoreIndex | null): void {
  injected = index ?? undefined;
  loaded = undefined;
}

export function loadCoreIndex(): Promise<CoreIndex> {
  if (injected) return Promise.resolve(injected);
  loaded ??= importByFileUrl(
    pathToFileURL(path.join(path.dirname(resolveTracedRuntimePath()), 'index.js')).href,
  );
  return loaded;
}
