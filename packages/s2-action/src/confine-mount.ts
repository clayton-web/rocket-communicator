/**
 * Mount the broad system trees first, then bind Node, Playwright, and Chromium
 * on top. Node installed under /usr/local is hidden if /usr is mounted later,
 * and the following remount then fails with "mount point not mounted".
 */
export function confineMountCommands(
  bin: { readonly mount: string; readonly mountpoint: string } = {
    mount: 'mount',
    mountpoint: 'mountpoint',
  },
): { setup: string[]; remount: string[] } {
  const mount = bin.mount;
  const point = bin.mountpoint;
  return {
    setup: [
      `${mount} --bind /usr "$RF/usr"`,
      `${mount} --bind /lib "$RF/lib"`,
      `if [ -d /lib64 ]; then mkdir -p "$RF/lib64"; ${mount} --bind /lib64 "$RF/lib64"; fi`,
      `${mount} --bind /bin "$RF/bin"`,
      `if [ -d /sbin ]; then mkdir -p "$RF/sbin"; ${mount} --bind /sbin "$RF/sbin"; fi`,
      'mkdir -p "$RF$NODEDIR" "$RF$PW" "$RF$CHROME"',
      `${mount} --bind "$NODEDIR" "$RF$NODEDIR"`,
      `${mount} --bind "$PW" "$RF$PW"`,
      `${mount} --bind "$CHROME" "$RF$CHROME"`,
    ],
    remount: [
      `${mount} -o remount,bind,ro "$NODEDIR"`,
      `${mount} -o remount,bind,ro "$PW"`,
      `${mount} -o remount,bind,ro "$CHROME"`,
      `${mount} -o remount,bind,ro /usr`,
      `${mount} -o remount,bind,ro /lib`,
      `${mount} -o remount,bind,ro /bin`,
      `if ${point} -q /sbin; then ${mount} -o remount,bind,ro /sbin; fi`,
      `if ${point} -q /lib64; then ${mount} -o remount,bind,ro /lib64; fi`,
    ],
  };
}

/** True when a later /usr mount would cover this directory. */
export function nodeLivesUnderUsr(nodeDir: string): boolean {
  return nodeDir === '/usr' || nodeDir.startsWith('/usr/');
}
