import { existsSync } from 'node:fs';

/** Directories that hold iptables when a login PATH omits sbin. */
export const TOOL_DIRECTORIES = ['/usr/sbin', '/sbin', '/usr/bin', '/bin'] as const;

/** Resolve a tool by absolute path. PATH is not consulted. */
export function resolveTool(
  name: string,
  exists: (candidate: string) => boolean = existsSync,
): string {
  if (name.includes('/')) {
    if (!exists(name)) throw new Error(`missing ${name}`);
    return name;
  }
  for (const dir of TOOL_DIRECTORIES) {
    const candidate = `${dir}/${name}`;
    if (exists(candidate)) return candidate;
  }
  throw new Error(`missing ${name}`);
}
