import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../../../scripts/guest/build-debian-guest.sh');
const template = path.resolve(here, '../../../scripts/guest/lima.template.yaml');
const provision = path.resolve(here, '../../../scripts/guest/provision-guest.sh');

function provisionInTemplate(yaml: string): string {
  const lines = yaml.split('\n');
  const start = lines.findIndex((line) => line === '    script: |');
  if (start < 0) throw new Error('lima template has no provision script');
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('      ')) body.push(line.slice(6));
    else if (line.trim() === '') body.push('');
    else break;
  }
  return `${body.join('\n').replace(/\n+$/, '')}\n`;
}

describe('Debian guest build', () => {
  it('plans an arm64 rootfs and does not install Lima', () => {
    const source = readFileSync(script, 'utf8');
    const lima = readFileSync(template, 'utf8');
    const guest = readFileSync(provision, 'utf8');
    expect(lima).toContain('mounts: []');
    expect(lima).toContain('ignore: true');
    expect(lima).toContain('cpus: 4');
    expect(lima).toContain('memory: 6GiB');
    expect(lima).toContain('disk: 40GiB');
    expect(lima).toContain('nestedVirtualization: false');
    expect(lima).toContain('networkOpts: { hostLoopback: false }');
    expect(lima).toContain("minimumLimaVersion: '2.3.0'");
    expect(lima).toContain('proto: any');
    expect(lima).toContain('guestIP: 0.0.0.0');
    expect(lima).toContain('guestIPMustBeZero: false');
    expect(lima).toContain('sha512:8fb40c025a9684d3');
    expect(lima).toContain('latest');
    expect(lima).toMatch(/drifts/);
    expect(lima).not.toContain('/Users');
    expect(lima).not.toContain('/home/');
    expect(lima).not.toMatch(/privileged:\s*true/);
    expect(lima).not.toContain('CAP_SYS_ADMIN');
    expect(provisionInTemplate(lima)).toBe(guest);
    expect(source).not.toContain('limactl');
    expect(source).not.toContain('brew install');
    const syntax = spawnSync('bash', ['-n', script], { encoding: 'utf8' });
    expect(syntax.status).toBe(0);
    const provisionSyntax = spawnSync('bash', ['-n', provision], { encoding: 'utf8' });
    expect(provisionSyntax.status).toBe(0);
    const plan = spawnSync('bash', [script, '--plan'], { encoding: 'utf8' });
    expect(plan.status, plan.stderr).toBe(0);
    expect(plan.stdout).toContain('arch: aarch64');
    expect(plan.stdout).toContain('debootstrap: debootstrap --arch=arm64');
    expect(plan.stdout).toContain('subuid_count: 64');
    expect(plan.stdout).toContain('slot_span: 16');
    expect(plan.stdout).toContain('subuid: rocket:100000:64');
    expect(plan.stdout).toContain(
      'packages: uidmap openssl iptables node-22.14.0 chromium-runtime',
    );
    expect(plan.stdout).toContain('user: rocket');
    expect(plan.stdout).toContain('setuid: newuidmap newgidmap');
    expect(plan.stdout).toContain('cpus: 4');
    expect(plan.stdout).toContain('memory: 6GiB');
    expect(plan.stdout).toContain('disk: 40GiB');
    expect(plan.stdout).toContain('lima_mounts: []');
    expect(plan.stdout).toContain('lima_install: no');
    expect(plan.stdout).toContain('users_mount: absent');
    expect(plan.stdout).toContain('privileged: no');
    expect(plan.stdout).toContain('cap_sys_admin: no');
    expect(plan.stdout).toContain('host_loopback: false');
    expect(plan.stdout).toContain('minimum_lima_version: 2.3.0');
    expect(plan.stdout).toContain('port_forward_proto: any');
    expect(plan.stdout).toContain('port_forward_guest_ip: 0.0.0.0');
    expect(plan.stdout).toContain('llmnr: no');
    expect(plan.stdout).toContain('multicast_dns: no');
    for (const name of ['uidmap', 'openssl', 'useradd', 'newuidmap', 'newgidmap']) {
      expect(guest).toContain(name);
    }
    expect(guest).toContain('LLMNR=no');
    expect(guest).toContain('MulticastDNS=no');
    expect(guest).toContain('unshare network namespace');
    expect(guest).not.toContain('Filled on the Mac');
    expect(guest).toContain('if [[ ! -f /etc/rocket/network-deny ]]');
    expect(guest).toContain('100.64.0.0/10');
    expect(guest).toContain('192.168.5.2');
    expect(guest).toContain('fe80::/10');
    expect(guest).toContain('Before=network-pre.target');
    expect(guest).toContain('User=rocket');
    expect(guest).toContain('RestartPreventExitStatus=77');
    expect(guest).toContain('ExecStartPre=+/usr/local/sbin/rocket-guest-firewall check');
    expect(guest).toContain('OnUnitInactiveSec=30');
    expect(guest).toContain('/usr/local/lib/rocket/guest/firewall.v4.rules');
    expect(guest).toContain('systemctl daemon-reload');
    expect(guest).toContain('systemctl enable --now rocket-guest-firewall-check.timer');
    expect(guest).toContain('Wants=network-pre.target');
    expect(guest).toContain('-d 255.255.255.255 --dport 67');
    expect(guest).not.toContain('-p udp --dport 67 -j RETURN');
    expect(guest).not.toContain('-P OUTPUT DROP');
    const refused = spawnSync('bash', [script, '--install-lima'], { encoding: 'utf8' });
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(/not installed/);
  });
});
