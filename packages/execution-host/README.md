# Execution host

Portable worker for Rocket Core. One process constructs `createDurableExecutionCoordinator`, claims queued tasks, and runs each task in its own slot.

Fixture mode uses an in-memory queue and an in-process Postgres. It does not read a database URL, start a browser, or send mail.

```bash
pnpm --filter @aicaa/db generate
pnpm --filter @aicaa/execution-host build
node packages/execution-host/dist/cli.js --fixture --once --slots 2
```

Docker, from the repository root, after the lockfile is installed:

```bash
docker compose -f packages/execution-host/docker-compose.yml up --build
```

The image command is `node dist/cli.js --fixture --once --slots 2`. The compose file caps the container at 4 CPUs and 6 GB of RAM, matching the guest. It does not create the 40 GB disk and it does not set `ROCKET_EXECUTION_DATABASE_URL`.

The confined guest is that same machine: 4 CPUs, 6 GiB of RAM, and a 40 GiB disk. Compose only caps CPU and memory; the disk is the guest volume. The Lima template uses those sizes so a confined drill is not smaller than the host the three slots and Chromium were sized for. The earlier template said 2 CPUs and 4 GiB, which was below that budget.

On the Mac, Lima is a separate install and this repository does not run it. The host needs an Apple silicon machine and Lima 2.3 or newer (`brew install lima`). The template sets `minimumLimaVersion: '2.3.0'`, so an older Lima refuses the file instead of ignoring `networkOpts.hostLoopback`. That option stops guest processes from reaching services on the Mac's 127.0.0.1. Lima 2.3 is the first release that accepts it.

The template uses Apple's `vz` virtualization, checks the Debian cloud image digest, and does not mount the host home directory or `/Users`. `mounts` is empty. The port-forward ignore rule sets `proto: any` and matches listeners on `0.0.0.0` (`guestIPMustBeZero: false`), so TCP and UDP guest ports are not published on the host. Lima still forwards SSH. Provisioning sets systemd-resolved `LLMNR=no` and `MulticastDNS=no`, so the guest does not listen on UDP 5353 or TCP/UDP 5355. Nested virtualization is off. The guest is not privileged and does not add Linux capabilities. The `rocket` user gets setuid `newuidmap` and `newgidmap` plus a 64-id subuid and subgid range, which is what rootless user namespaces need. `rocket`'s login shell reads `~/.profile`, which adds `/usr/sbin`. A service unit does not read that file, so the unit must set `PATH` itself. The confined process resolves `mount`, `umount`, `pivot_root`, `iptables`, and `ip6tables` by absolute path.

`/etc/rocket/network-deny` is not enforced and is not rewritten on later boots. A launched scenario is confined by its unshare network namespace, which does not inherit the guest firewall.

Root, not the `rocket` user, installs the firewall. The oneshot is wanted by `sysinit.target` and `multi-user.target` and is ordered `Before=network-pre.target`, so it does not depend on cloud-init pulling `network-pre.target` in. It applies the filter table with `iptables-restore` and `ip6tables-restore` in one commit each, checks the live rules, and writes `/run/rocket/guest-firewall`. That file is mode `0444` and owned by root. It records the boot id, the time, and the sha256 of the canonical rules. The worker never runs `iptables`. Before it claims or starts a task it accepts the file only when the owner is root, the mode is not group- or world-writable, the boot id is the current boot, and the digest matches the rules it expects. Anything else exits `guest_firewall_missing` or `guest_firewall_unverified` and does not claim. `/run` is empty after reboot, and a new boot id would invalidate a copied file anyway.

The drops cover RFC1918, link-local, CGNAT, and the other non-global IPv4 ranges, plus IPv6 unique-local and link-local. The Lima gateway `192.168.5.2` is inside `192.168.0.0/16`. Exceptions, and nothing else, return first: loopback, established replies (including `limactl shell`), DNS to `192.168.5.2` and `192.168.5.3`, DHCP ports 67 and 68, and IPv6 neighbor discovery. There is no general outbound block.

Create, start, stop, and delete the instance from the repository root. The build script does not run these:

```bash
limactl create --tty=false --name=rocket-guest scripts/guest/lima.template.yaml
limactl start rocket-guest
limactl stop rocket-guest
limactl delete rocket-guest
```

Live mode is not the default and requires `--worker-id` and `--org`. The process reads the Postgres URL from the environment variable named by `--database-url-env` (default `ROCKET_EXECUTION_DATABASE_URL`), then deletes that variable before any child starts. Put the value in the guest's root-owned `0600` file and export it into the process. Do not pass the URL on the command line. Without `--once`, the process keeps polling until SIGINT or SIGTERM.

`stop_everything`, `kill`, and shutdown insert one row in `execution_org_stop` for the organization. While that row exists, no worker claims or launches consequential tasks. Heartbeats do not remove it, and the host has no resume command. Any SIGTERM or planned restart latches the org stop, so work stays paused until the owner resumes it.

Resuming after a stop is four steps, in this order. Each SQL statement requires a signed owner ruling before it is run. The same order is in `docs/DEPLOYMENT.md`.

1. Stop the worker process first, with SIGTERM. Shutdown re-inserts the `execution_org_stop` row with reason `shutdown`, so a delete done while the process is still exiting is overwritten.
2. Delete the organization's stop row:

```sql
DELETE FROM execution_org_stop WHERE organization_id = '<organization>';
```

3. Clear that worker's `graceful_stop_at`:

```sql
UPDATE execution_host_liveness
SET graceful_stop_at = NULL
WHERE worker_id = '<worker-id>'
  AND graceful_stop_at IS NOT NULL;
```

Clearing `graceful_stop_at` while the worker is running has no effect, because the running process keeps its in-memory value. Starting again under a new worker id takes the place of this statement. The organization stop row still has to be deleted.

4. Start the worker.
