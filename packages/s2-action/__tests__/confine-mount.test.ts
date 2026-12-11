import { describe, expect, it } from 'vitest';
import { confineMountCommands, nodeLivesUnderUsr } from '../src/confine-mount.js';
import { resolveTool } from '../src/tool-path.js';

describe('confined mount order', () => {
  it('bind-mounts Node under /usr/local after /usr, then remounts that bind first', () => {
    expect(nodeLivesUnderUsr('/usr/local/bin')).toBe(true);
    const { setup, remount } = confineMountCommands();
    const mounted = setup.join('\n');
    const usr = mounted.indexOf('mount --bind /usr "$RF/usr"');
    const made = mounted.indexOf('mkdir -p "$RF$NODEDIR"');
    const node = mounted.indexOf('mount --bind "$NODEDIR" "$RF$NODEDIR"');
    expect(usr).toBeGreaterThanOrEqual(0);
    expect(made).toBeGreaterThan(usr);
    expect(node).toBeGreaterThan(made);
    const readonly = remount.join('\n');
    expect(readonly.indexOf('remount,bind,ro "$NODEDIR"')).toBeLessThan(
      readonly.indexOf('remount,bind,ro /usr'),
    );
  });
});

describe('tool paths', () => {
  it('uses the fixed directory list and ignores PATH', () => {
    const seen: string[] = [];
    const found = resolveTool('iptables', (candidate) => {
      seen.push(candidate);
      return candidate === '/usr/sbin/iptables';
    });
    expect(found).toBe('/usr/sbin/iptables');
    expect(seen[0]).toBe('/usr/sbin/iptables');
    expect(seen).not.toContain('iptables');
  });

  it('fails closed when none of the directories has the tool', () => {
    expect(() => resolveTool('ip6tables', () => false)).toThrow(/missing ip6tables/);
  });
});
