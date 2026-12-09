export interface MountEntry {
  readonly root: string;
  readonly mountPoint: string;
  readonly fsType: string;
  readonly source: string;
}

const NO_BACKING = new Set(['tmpfs', 'proc', 'sysfs', 'devtmpfs', 'cgroup', 'cgroup2', 'devpts']);

function unescapeMount(value: string): string {
  return value.replace(/\\([0-7]{3})/g, (_, octal: string) =>
    String.fromCharCode(Number.parseInt(octal, 8)),
  );
}

/** Parse /proc/self/mountinfo. Optional fields stop at the " - " separator. */
export function parseMountinfo(text: string): MountEntry[] {
  const entries: MountEntry[] = [];
  for (const line of text.split('\n')) {
    const separator = line.indexOf(' - ');
    if (separator < 0) continue;
    const left = line.slice(0, separator).split(' ');
    const right = line.slice(separator + 3).split(' ');
    if (left.length < 6 || right.length < 2) continue;
    entries.push({
      root: unescapeMount(left[3]),
      mountPoint: unescapeMount(left[4]),
      fsType: right[0],
      source: unescapeMount(right[1]),
    });
  }
  return entries;
}

function isInside(candidate: string, root: string): boolean {
  const prefix = root.endsWith('/') ? root.slice(0, -1) : root;
  return candidate === prefix || candidate.startsWith(`${prefix}/`);
}

/**
 * Rewrite a path seen inside a mount namespace to its bind-mount backing path.
 * tmpfs and pseudo filesystems have no host backing file and are left unchanged.
 * A /tmp or /var/tmp shadow is allowed only when that backing path sits inside the run directory.
 */
export function resolveApparentPath(apparent: string, mounts: readonly MountEntry[]): string {
  const matches = mounts.filter(
    (entry) => apparent === entry.mountPoint || apparent.startsWith(`${entry.mountPoint}/`),
  );
  matches.sort((left, right) => right.mountPoint.length - left.mountPoint.length);
  const entry = matches[0];
  if (!entry) return apparent;
  if (NO_BACKING.has(entry.fsType)) return apparent;
  if (!entry.root.startsWith('/') || entry.root === '/') return apparent;
  if (entry.mountPoint !== '/tmp' && entry.mountPoint !== '/var/tmp') return apparent;
  const rest = apparent.slice(entry.mountPoint.length);
  return `${entry.root}${rest}`;
}

export function classifyWritePath(
  apparent: string,
  runDir: string,
  mounts: readonly MountEntry[],
): 'allowed' | 'outside' {
  const resolved = resolveApparentPath(apparent, mounts);
  return isInside(resolved, runDir) ? 'allowed' : 'outside';
}
