import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { resolveTracedRuntimePath } from '@/lib/db/db-runtime-entry';

/**
 * Same non-static import hook as the traced runtime bridge.
 * A static `@aicaa/db` specifier is not chunkable, and a bare import() can be
 * elided by the bundler. Tests inject the module.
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
  const specifier = pathToFileURL(
    path.join(path.dirname(resolveTracedRuntimePath()), 'index.js'),
  ).href;
  loaded ??= importByFileUrl(specifier);
  return loaded;
}
