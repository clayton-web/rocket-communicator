import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../../../scripts/guest/build-debian-guest.sh');
const template = path.resolve(here, '../../../scripts/guest/lima.template.yaml');

describe('Debian guest build', () => {
  it('plans an arm64 rootfs and does not install Lima', () => {
    const source = readFileSync(script, 'utf8');
    const lima = readFileSync(template, 'utf8');
    expect(lima).toContain('mounts: []');
    expect(lima).toContain('ignore: true');
    expect(lima).toContain('sha512:8fb40c025a9684d3');
    expect(lima).toContain('latest');
    expect(lima).toMatch(/drifts/);
    expect(lima).not.toContain('/Users');
    expect(source).not.toContain('limactl');
    expect(source).not.toContain('brew install');
    const syntax = spawnSync('bash', ['-n', script], { encoding: 'utf8' });
    expect(syntax.status).toBe(0);
    const plan = spawnSync('bash', [script, '--plan'], { encoding: 'utf8' });
    expect(plan.status, plan.stderr).toBe(0);
    expect(plan.stdout).toContain('arch: aarch64');
    expect(plan.stdout).toContain('debootstrap: debootstrap --arch=arm64');
    expect(plan.stdout).toContain('subuid_count: 64');
    expect(plan.stdout).toContain('slot_span: 16');
    expect(plan.stdout).toContain('subuid: rocket:100000:64');
    expect(plan.stdout).toContain('lima_mounts: []');
    expect(plan.stdout).toContain('lima_install: no');
    expect(plan.stdout).toContain('users_mount: absent');
    const refused = spawnSync('bash', [script, '--install-lima'], { encoding: 'utf8' });
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(/not installed/);
  });
});
