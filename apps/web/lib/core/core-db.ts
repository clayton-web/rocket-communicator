import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { resolveTracedRuntimePath } from '@/lib/db/db-runtime-entry';

/**
 * Core persistence loads the built package index by a runtime file URL.
 * A static `@aicaa/db` specifier is not chunkable in the web server bundle.
 * Tests inject the module; Vitest cannot evaluate that dynamic import.
 */
export type CoreIndex = typeof import('@aicaa/db');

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
  loaded ??= import(specifier);
  return loaded;
}
