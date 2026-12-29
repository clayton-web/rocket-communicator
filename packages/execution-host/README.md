# Execution host

The live worker accepts conversation tasks and stop/cancel controls. Confined S2 scenarios and fixture CLI mode were retired in R5; obsolete requests are refused. Scripted coordinator tests use an injected test fixture, not an executable browser scenario.

The retained Docker definition requires an explicit live command with worker ID, organization and database configuration; its default invocation fails closed. The guest firewall and the target environment below remain required. For historical S2 instructions use the R4 checkpoint.

The confined guest is that same machine: 4 CPUs, 6 GiB of RAM, and a 40 GiB disk. Compose only caps CPU and memory; the disk is the guest volume. The Lima template uses those sizes so a confined drill is not smaller than the host the three slots and Chromium were sized for. The earlier template said 2 CPUs and 4 GiB, which was below that budget.

On the Mac, Lima is a separate install and this repository does not run it. The host needs an Apple silicon machine and Lima 2.3 or newer (`brew install lima`). The template sets `minimumLimaVersion: '2.3.0'`, so an older Lima refuses the file instead of ignoring `networkOpts.hostLoopback`. That option stops guest processes from reaching services on the Mac's 127.0.0.1. Lima 2.3 is the first release that accepts it.

The template uses Apple's `vz` virtualization, checks the Debian cloud image digest, and does not mount the host home directory or `/Users`. `mounts` is empty. The port-forward ignore rule sets `proto: any` and matches listeners on `0.0.0.0` (`guestIPMustBeZero: false`), so TCP and UDP guest ports are not published on the host. Lima still forwards SSH. Provisioning sets systemd-resolved `LLMNR=no` and `MulticastDNS=no`, so the guest does not listen on UDP 5353 or TCP/UDP 5355. Nested virtualization is off. The guest is not privileged and does not add Linux capabilities. The `rocket` user gets setuid `newuidmap` and `newgidmap` plus a 64-id subuid and subgid range, which is what rootless user namespaces need. `rocket`'s login shell reads `~/.profile`, which adds `/usr/sbin`. A service unit does not read that file, so the unit must set `PATH` itself. The confined process resolves `mount`, `umount`, `pivot_root`, `iptables`, and `ip6tables` by absolute path.

`/etc/rocket/network-deny` is not enforced and is not rewritten on later boots. Conversation and Messages browser access remain subject to their separate containment and authorization requirements below.

Root, not the `rocket` user, installs the firewall. The authoritative rules are `scripts/guest/firewall.v4.rules` and `scripts/guest/firewall.v6.rules`. The oneshot is wanted by `sysinit.target` and `multi-user.target`, pulls in `network-pre.target` with `Wants=`, and is ordered `Before=network-pre.target`. It deletes any marker, loads those files with `iptables-restore` and `ip6tables-restore`, and compares the live save to a canonical save of the same files taken in a throwaway network namespace. `iptables-save` rewrites rule text, so the checked-in file is not compared as raw text. Only a match writes `/run/rocket/guest-firewall`. That marker is mode `0444`, owned by root, and holds the boot id and the sha256 of the two files. The worker never runs `iptables`. It hashes the root-owned copies at `/usr/local/lib/rocket/guest`, the same directory as `cli.js`. Before it claims or starts a task it accepts the marker only when the owner is root, the mode is not group- or world-writable, the boot id is the current boot, and the hash is the hash of those files. Anything else exits `guest_firewall_missing` or `guest_firewall_unverified` and does not claim. The worker unit declares `Requires=` and `After=` on `rocket-guest-firewall.service`, so restarting the firewall unit stops the worker. That stop exits 77, writes `/var/lib/rocket/org-stop`, and the shutdown path writes `execution_org_stop`. Do not restart the firewall unit to reload rules. The unit runs `rocket-guest-firewall check` as root before start, and a timer runs that check about every 30 seconds. A rules mismatch removes the marker at once. A check that cannot run (a missing tool, `unshare`, or a save error) leaves the marker until the second consecutive failure, which removes it and logs an alert. The first such failure writes the root-owned flag `/run/rocket/guest-firewall-suspend`. While it exists the worker claims and launches no new task, and it writes `forward-pause` into each in-flight scenario's run directory, so the gate refuses every consequential request with `firewall-paused`. Local processing and orderly termination continue. A flag that cannot be read counts as present, and a flag that cannot be written removes the marker. A check that matches leaves the marker where it is and clears that counter and the flag.

The rules drop new traffic to non-global addresses and still allow loopback, established replies (including `limactl shell`), Lima DNS, and DHCP only to the Lima gateway `192.168.5.2` and the usernet and limited broadcasts. There is no general outbound block.

Create, start, stop, and delete the instance from the repository root. The build script does not run these:

```bash
limactl create --tty=false --name=rocket-guest scripts/guest/lima.template.yaml
limactl start rocket-guest
limactl stop rocket-guest
limactl delete rocket-guest
```

Live mode is not the default and requires `--worker-id` and `--org`. A read-only Step 6 planner is off unless `ROCKET_STEP6_LIVE_PLANNER` is exactly `true` and `OPENAI_API_KEY` is present. The key is removed from the process environment after it is read and is not passed to a scenario, to Vercel, or to Android. The planner answers informational questions and may search the web and read permitted public HTTPS pages after shared source, SSRF, credential, and read-only checks. An isolated Windows/dev host sets `CORE_ISOLATED_DEV_HOST=true` so the Linux `/run/rocket/guest-firewall` marker is not required. Browser tools turn on only when both `CORE_BROWSER_EXECUTABLE` and `CORE_BROWSER_USER_DATA_DIR` are set. Page fetches use manual redirects, re-check every Location, pin a checked DNS address, and stop after 3 hops. The model fetch rejects redirects and sends `max_completion_tokens` (visible plus reasoning tokens) from `ROCKET_STEP6_MAX_OUTPUT_TOKENS` (default 4096, at most 8192) with `reasoning_effort: low`; GPT-6.2 Sol rejects `max_tokens` and effort `none`. A non-2xx model response stops the task as `model-error:<status>:<code or type>[:<param>]` (at most 64 characters, identifier-shaped provider fields only, never the error message), and an empty reply cut off by the provider as `model-incomplete:<finish_reason>`. The reason is the task run's `stop_reason` and the execution's `error_class`. A failed call without provider usage keeps its full reservation as an `uncertain` commitment (billing unknown); only provider usage settles a commitment with an `actual` measurement. Before each call the worker reserves uncached input plus that output cap, times `ROCKET_STEP6_CALL_CONCURRENCY` (default 1) and `ROCKET_STEP6_CALL_ATTEMPTS` (default 1), at the `gpt-6.2-sol` rates in `packages/rocket-core/src/pricing.ts`. The call is refused when that reservation would exceed the per-task limit (`ROCKET_STEP6_TASK_LIMIT_USD`) or the monthly limit (`ROCKET_STEP6_MONTHLY_LIMIT_USD`); each defaults to `ROCKET_STEP6_SPEND_LIMIT_USD` (default 2.40) when unset. The reserved amount, the estimated amount, and the provider actual stay on separate usage rows. A consequential model reply is not executed. The org-stop latch (`/var/lib/rocket/org-stop`, exit 77) is never cleared or overridden by this path. Placing the key is a separate owner step. The default model id `gpt-6.2-sol` needs owner confirmation before a key is placed.

The worker unit reads `/etc/rocket/worker.env`, which must be `root:root` mode `0600`. systemd loads that file into the process. The rocket user cannot open it. The process never reads `OPENAI_API_KEY` from a Vercel environment (`VERCEL` set) and, when `ROCKET_WORKER_ENV_FILE` is set, reads planner and spend settings only from that file. The file holds:

- `ROCKET_EXECUTION_DATABASE_URL` (connects as `rocket_runner`; the owner binds that role to `ROCKET_ORGANIZATION_ID` with `INSERT INTO execution_runner_org (role_name, organization_id) VALUES ('rocket_runner', '<org>')`, migration `20261213120000_runner_org_grants`)
- `ROCKET_WORKER_ID`
- `ROCKET_ORGANIZATION_ID`
- `ROCKET_STEP6_LIVE_PLANNER` (`true` to enable)
- `OPENAI_API_KEY` (owner-placed; never copied into the repo, Vercel, or Android)
- `OPENAI_BASE_URL` (optional, https only, default `https://api.openai.com/v1`)
- `OPENAI_MODEL` (optional, default `gpt-6.2-sol`)
- `ROCKET_STEP6_MAX_OUTPUT_TOKENS` (optional, default 4096, at most 8192; sent as `max_completion_tokens`)
- `ROCKET_STEP6_SPEND_LIMIT_USD` (optional, default `2.40`)
- `ROCKET_STEP6_TASK_LIMIT_USD` (optional): per-task ceiling. Unset or blank: uses `ROCKET_STEP6_SPEND_LIMIT_USD` if that is set, otherwise `2.40`.
- `ROCKET_STEP6_MONTHLY_LIMIT_USD` (optional): monthly ceiling. Unset or blank: uses `ROCKET_STEP6_SPEND_LIMIT_USD` if that is set, otherwise `2.40`.
  - `ROCKET_STEP6_SPEND_LIMIT_USD` stays supported and sets both limits, except where the matching specific variable is set. Each limit must be above 0 and at most 1000. Any non-blank malformed value in any of the three variables refuses Step 6 calls (`spend_limit`); an invalid shared value is refused even when both specific values are valid.
- `ROCKET_STEP6_CALL_CONCURRENCY` (optional, default 1)
- `ROCKET_STEP6_CALL_ATTEMPTS` (optional, default 1; `ROCKET_STEP6_CALL_RETRIES` is accepted as an alias)
- `CORE_CONVERSATION_WEB_SEARCH` (optional; unset or any value other than `false` leaves native web search on)
- `CORE_ISOLATED_DEV_HOST` (`true` skips the Linux guest firewall marker on an isolated Windows/dev host)
- `CORE_BROWSER_EXECUTABLE` and `CORE_BROWSER_USER_DATA_DIR` (both required to expose browser tools)
- `CORE_BROWSER_HEADLESS` (`false` shows the isolated browser; otherwise headless)

The process reads the URL from the environment variable named by `--database-url-env` (default `ROCKET_EXECUTION_DATABASE_URL`), then deletes that variable before any child starts. It also deletes `OPENAI_API_KEY` after reading it. Do not pass the URL or the key on the command line. Without `--once`, the process keeps polling until SIGINT or SIGTERM.

`stop_everything`, `kill`, and stop-path shutdowns insert one row in `execution_org_stop` for the organization. While that row exists, no worker claims or launches consequential tasks. Heartbeats do not remove it, and the host has no resume command. A systemd auto-restart must not clear that stop (EDD-61).

A plain SIGTERM or SIGINT with no stop present (planned restart, deploy, OS shutdown, a `rocket-guest-firewall.service` restart through `Requires=`) is an operational shutdown: in-flight work is cancelled with the emergency-stop preservation, nothing is latched, the process exits 0, and the next start claims work with no database step (pt246u). If any stop is present when the signal arrives or appears before exit (org stop row, stored `graceful_stop_at`, set or unreadable `/var/lib/rocket/org-stop`, an unreadable `execution_org_stop` read, or a halt), or the shutdown follows an error, it is a stop: the row, `graceful_stop_at` and exit 77, exactly as before. Details: `docs/DEPLOYMENT.md`, "Execution host graceful stop".

Resuming after an emergency, org or error-path stop is the signed database steps, then the root file, then the unit. Each SQL statement requires a signed owner ruling before it is run. The same order is in `docs/DEPLOYMENT.md`.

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

4. As root, remove `/var/lib/rocket/org-stop`.
5. If the unit is start-limited, `systemctl reset-failed rocket-guest-worker.service`.
6. `systemctl start rocket-guest-worker.service`.

## Target environment

Authoritative description of the confined guest. Other documents point here and do not restate it.

The guest is Debian 12 under Lima (provisionally preferred, EDD-57). `mounts` and `hostLoopback` are in the template paragraph above. The worker is the unprivileged `rocket` user: no sudo and no `CAP_NET_ADMIN`, so it cannot read the firewall rules. The worker unit sets `PATH` to `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`. A login-shell `PATH` is a different file. Every system tool is still resolved by absolute path in `packages/s2-action/src/tool-path.ts`. Node is installed under `/usr/local`. A `/usr` bind mount must not shadow that Node. `iptables` uses the nft backend.

GitHub Actions `ubuntu-24.04` does not represent this guest. Validate as a non-root user with the S2 test invocation:

```bash
env -i PATH=/usr/local/bin:/usr/bin:/bin pnpm --filter @aicaa/s2-action test -- --reporter=verbose
```

The guest firewall model is [DECISION_REGISTER.md](../../docs/rocket-core/DECISION_REGISTER.md) EDD-60. `/etc/rocket/network-deny` is a separate deny file and is not that ruleset.

The `limactl` commands above are an installation. List foreseeable unrelated system changes before running them ([ENGINEERING_WORKFLOW.md](../../docs/ENGINEERING_WORKFLOW.md), EDD-59). Installing Lima stays separately authorized (DECISION_REGISTER §2c). Worker supervision and the Step 5 drills are EDD-61 and EDD-62.

### Conversation browser release boundary

The shared source exclusions apply by default to conversation tools and always to confined S2. Only the operator's `CORE_CONVERSATION_AUTHORIZED_SOURCE_HOSTS` worker setting can admit exact restricted DNS hostnames to conversation browser/read_page (comma-separated, empty by default; invalid entries reject the whole list). No wildcard, parent-domain inheritance, user prompt, approval, or dev-mode override. Add a host only after documenting both owner and platform authorization for the specific read-only access. Restart the worker to change or revoke the list; never put it in a model payload. It does not grant login access or authorize any write. Only DNS-named HTTPS destinations on port 443 are permitted. The conversation browser uses an authenticated ephemeral loopback CONNECT proxy that checks all DNS answers and connects to a checked address. Playwright routes normal requests and closes WebSockets, blocks service workers, and discards extra tabs. The proxy enforces destination restrictions, not encrypted path/method classification on redirect hops. Native provider web search is a separate capability; browser network enforcement does not govern it.

For a documented, independently verified read-only background RPC that needs POST, `CORE_CONVERSATION_READ_RPC_URLS` accepts comma-separated exact HTTPS origin/path URLs (empty by default, invalid entries fail closed). Never include a write-capable or opaque multiplexed/batch endpoint, a query, wildcard, credential, or a URL discovered solely from model output. A bare public API `key` parameter is permitted only on these operations; other credential and destination checks remain. No form-navigation POST, PUT/PATCH/DELETE, automatic redirect or retry is added. Before setting this option even in dev, verify the actual Playwright route.fetch traffic uses the pinned proxy (including a closed-proxy and redirect test); without that proof leave it unset. The operator is responsible for verifying the endpoint and its accepted payloads are read-only under platform authorization. Do not infer read-only semantics from the endpoint name alone. The general browser is not a substitute for server-side scoped APIs or an approval-gated write capability.

Before enabling the conversation browser on a host, independently verify that Chromium can reach the network only through the pinned proxy (including startup, redirects, subresources, popups, DNS, WebRTC, and WebSockets), with a host-level egress boundary that does not touch other users or production workers. Keep the authorized-source list empty until the platform authorizes the intended access. In particular, a member login alone does not establish automated-access permission. This change does not relax POST, WebSocket, credential URL, or consequential URL restrictions; a permitted host may still be incompatible with the read-only browser. If verification is incomplete, leave the browser environment variables unset; permitted read_page and normal conversation remain available. Never test these controls by transmitting a request to a restricted service or a real private-network service.

### MI-003 — paired Google Messages (dev, read-only)

This phase extends MI-002; it does not change Android notification intake. No outbound
tool or permission, new schema, API, or APK is introduced. In the isolated web project set
`CORE_MESSAGES_WEB_ENABLED=true` and `CORE_ISOLATED_DEV_HOST=true` only for the configured
owner. In the isolated worker set both flags and `CORE_MESSAGES_BROWSER_USER_DATA_DIR` to
the dedicated paired profile, optionally `CORE_MESSAGES_BROWSER_HEADLESS=false`.
**Remove the paired profile from `CORE_BROWSER_USER_DATA_DIR` before restarting the worker**;
that variable is for a separate general browser. Leave it unset if there is no separate
profile. General browsing always refuses the paired Messages host, regardless of the authorized-source list. Place an empty `.rocket-messages-profile` marker file inside the paired profile
directory before worker startup. The general browser refuses the designated
`brave-profile-mi003` path and marked profiles even if the Messages flag is off or the
Messages profile variable is missing.

First verify the NVI-001 host egress boundary. Messages uses the same DNS-pinned proxy,
a fixed exact Google-host policy, and fixed read selectors. The base host set contains
messages.google.com, www.gstatic.com, ssl.gstatic.com, instantmessaging-pa.googleapis.com,
instantmessaging-pa.clients6.google.com, instantmessaging-pa-jms-us.clients6.google.com,
and people-pa.clients6.google.com. A supplied `CORE_MESSAGES_NETWORK_HOSTS` value may
only name members of that set. Review any additional host using host-only bounded blocked
host diagnostics; do not broaden the policy or restore unrestricted navigation. App
transport may need POST and WebSocket; those capabilities are not exposed to the model
as general browser tools. Block service workers and downloads, close duplicate tabs,
and close the paired context after each turn. Sign-in or a conflicting active tab
requires owner intervention; do not automate pairing, credentials or the Use here action.

The owner can request a bounded recent inbox overview, search by displayed recipient
name/full phone number or topic in recent safe snippets, read selected relevant
threads, and draft or revise a reply in ordinary chat. Snippets are not necessarily
incoming; verify direction and time from thread rows. Timestamps are site labels,
nullable when missing. Ask the owner to distinguish ambiguous named recipients
before selecting a thread or drafting. Opening a thread may mark it read. Search is
not exhaustive or full-history topic search; older history is bounded; non-text
content and OTP/financial alerts are filtered using the existing MI-002 domain rule.
A deliberate on-demand inbox review may include nonprofessional conversations;
do not treat it as authorization for background collection or transmission to other tools.
Returned tool output is turn-local; ordinary assistant answers follow existing conversation
retention. After a Messages lookup, only Messages tools remain available for that turn.
No bulk synchronization or background read.

Acceptance on PR #114: disabled by default; paired profile cannot be generic browser;
NVI network tests pass; synthetic duplicate names, account slot, direction, alert exclusion,
pagination, no compose/send touched, and auth failure handled. On dev only, verify inbox
overview, recent incoming messages, important-message review, topic/recipient search,
ambiguity, status accuracy, and draft/revision for a named synthetic contact. Check that
MI-002, Gmail and normal conversation still work, no outbound events occur, and the profile
unlocks. Verify live timestamp and snippet selectors and bounded coverage. Before enabling
any owner-approved sending, separately implement and validate exact recipient/body
binding, durable one-shot claim, explicit UI authorization and outcome verification;
uncertain outcomes must never retry automatically.
