import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { resolveTracedRuntimePath } from '@/lib/db/db-runtime-entry';

/**
 * Core persistence is loaded from the built package index by file URL.
 * A static value import from `@aicaa/db` does not survive the web server bundle.
 */
const importByFileUrl = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<typeof import('@aicaa/db')>;

export type CoreIndex = Awaited<ReturnType<typeof importByFileUrl>>;

let loaded: Promise<CoreIndex> | undefined;

function isVmImportError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = 'code' in error ? String(error.code) : '';
  return (
    code === 'ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING' ||
    /dynamic import callback/i.test(error.message)
  );
}

export function loadCoreIndex(): Promise<CoreIndex> {
  loaded ??= (async () => {
    const indexPath = path.join(path.dirname(resolveTracedRuntimePath()), 'index.js');
    try {
      return await importByFileUrl(pathToFileURL(indexPath).href);
    } catch (error) {
      if (!isVmImportError(error)) throw error;
      // Vitest's VM cannot run the traced file-URL import. The package entry is the same module.
      return import('@aicaa/db');
    }
  })();
  return loaded;
}
