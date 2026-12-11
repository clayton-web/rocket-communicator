# S2 action execution

Local, credential-free action cycle: observe, prepare, authorize, execute once, then verify from the fixture log. No live model, no spend, and no production activation. Rocket Core still supplies spend ceilings, the zero-token budget check, injection screening, usage rows, the core report, status transitions, and the verifier judgment.

## Enforcement

The browser driver is namespace uid 1, inside its own network and pid namespace, and a mount namespace whose root is a private tree. The runtime is a read-only bind of a root-owned tmpfs. The jail bind-mounts only `actions`, `inbox`, `executor` and `control` writable. System libraries, `/lib64` when present, the node binary, the Playwright package, and the Chromium directory are read-only. `/tmp`, `/run`, `/var/tmp`, `/dev/shm` and `/opt/sand-managed` are empty tmpfs mounts, so host unix sockets and host temporary files are not visible. Path-based unix sockets are not limited by a network namespace; the mount mask is what hides them. The gate accepts only an origin-form request target.

Live web leaves through the egress bridge, which is not in the browser network namespace. The bridge writes the gate's exact request bytes and adds no header or body of its own. It forwards a request only when the shared classifier (`@aicaa/s2-action/classify`) marks it read-only, or when a consequential request carries an approval. Prohibited sources — MLS, Paragon, and the OTD-09 Craigslist exclusion — are denied at the gate and again at the bridge, by domain and by resolved IP, and approval does not override that denial. Each redirect hop is classified again. A 307 or 308 that preserves a POST is consequential. The bridge resolves a name once per connection and pins that address. Loopback, RFC 1918, link-local (including 169.254.169.254), IPv6 unique-local, the guest host gateway, and the Mac LAN are refused, including IP literals. Proxy environment variables and service-worker fetches are refused. Upstream TLS is checked against the system trust store. A CAPTCHA, an access restriction, an automation prohibition, or an injection page that asks for a submit stops the exchange and is reported.

The TLS gate is a separate process. It forwards a request only when a one-shot ticket matches the method, absolute URL, exact body bytes, content-type, and the cookie header on the wire. It forwards only `host`, `content-type`, `content-length` and `cookie`, and it refuses `Transfer-Encoding` and the other headers in `REJECTED_HEADERS`. The fixture listens on a mode `0600` unix socket. The driver is headless Chromium from this package's Playwright (`playwright-core` 1.62). The profile pins the SPKI of the gate certificate minted for the run by the S2 test CA. Chromium's built-in public root store is still present. The gate is the only reachable host, so those roots are not an egress path. A page fetch or form submit is abort-captured, and the one continued POST is the authorized replay. A WebSocket is closed in the browser and is not connected to the gate. A service-worker fetch that the route does not see can still reach the gate, which refuses it. The browser netns drops every egress except TCP to the gate, so there is no direct DNS or other TCP path, and the mount mask still hides host sockets. `gate.log` and `fixture.log` are not mounted into the jail. The inner process reads them.

The owner signs a payload that includes the action id, the digest, the expiry, the cost, and an owner-chosen nonce. The authorizer accepts that file only when it is owned by the owner uid, creates the ticket with an exclusive write, and records the action id plus the owner nonce so the same approval cannot be issued twice. It accepts only a P-256 public key and rejects a high-S ECDSA signature. Expiry cannot be later than the 120 second action cap. Issue files are accepted only from the authorizer uid. Arm files are accepted only from the executor uid. Consumed tickets are recorded on disk.

## Bodies

The gate replays exact body bytes for any content type. It does not rebuild HTML forms. Tests cover `application/x-www-form-urlencoded` and `application/json`.

## Limitations

- The gate is namespace uid 0 with no capabilities. That uid is the host user, who owns the subordinate id range and can mint any role's files. The host user is the trust boundary.
- Isolation is between the role uids, not between every process that shares the executor uid.
- The confinement harness signs with a synthetic P-256 key, normalized to low-S, so the isolation job can run without a phone. The authorizer accepts only P-256 and rejects a high-S signature, a wrong key, a replay of the same action id and nonce, an expired approval, a digest that does not match the prepared action, an approval for a different action id, and an expiry past the 120 second cap. The harness signer is not the operational owner.
- The approval screen shows the method, origin, path, the content type, the cost, and the expiry. It recomputes the action digest from the bound fields and does not sign on a mismatch. It does not show the raw body or a body size.
- `setInvalidatedByBiometricEnrollment(true)` is deliberate. The key accepts a strong biometric or the screen lock, and a new fingerprint must not leave the old key usable. Android then throws `KeyPermanentlyInvalidatedException`. The phone requires an explicit new key and a new enrollment. It does not generate a replacement by itself. A key whose parameters are not per-use P-256 with both authenticators and this invalidation flag is also refused.
- The web confirm route keeps its replay record in process memory, keyed by action id and nonce. S2 keeps the same pair as an exclusive on-disk ticket. A process restart clears only the web record. A parity test of the web gate and the S2 verifier is still needed; they currently duplicate the check because the web build does not import this package.
- The confirm route checks the owner signature, then the existing approval id and action hash. It does not yet bind the signature to that approval id and action hash. That binding is required before live S2 wiring.
- Exporting the Keystore public key for registration is part of the owner-coordinated enrollment step. There is no export and no enrollment route in this change.
- The driver jail bind-mounts the system libraries, `/lib64` when present, the node binary, the Playwright package, and the Chromium directory read-only, because the process has to start. `/run`, the host `/tmp`, `/var/tmp`, `/dev/shm` and `/opt/sand-managed` are empty tmpfs mounts. The old root is unmounted. The jail's `/proc` is the holder's pid namespace with `hidepid=2`.
- Chromium is launched with `--no-sandbox` inside the S2 user namespace. Chromium's own sandbox is not the enforcement boundary. The namespace, the egress policy, and the gate are.
- The profile pins this run's gate certificate, the leaf the S2 test CA minted, so that certificate is accepted. Chromium's built-in public root store remains. Certificate errors are not ignored for other keys. The gate is the only reachable host.
- Chromium will not emit `Transfer-Encoding`. The transfer-encoding cycle test sends that header with a raw TLS client inside the jail. An authorization header is a separate Chromium case, and the gate refuses both. `CONNECT` is a second Chromium context whose proxy is the gate. The browser user-data directory for the executor is under `executor/`, which the privacy scan skips. The imitator uses a fresh directory under the jail's empty `/tmp`.
- The runtime lives on a private tmpfs with its own `package.json` and is not writable by the executor. The run directory is mode `0711` under a non-listable temp parent, because subordinate ids cannot traverse `/home/runner`. Only `actions`, `inbox`, `executor` and `control` are writable inside the jail.
- `ip_forward` cannot be cleared inside this user namespace and stays 1. The driver has no route beyond the gate veth, and the fixture has no IP address.
- History, usage, and the verdict still live in a mode `0700` directory in the run folder. The jailed roles do not open a database connection. After the run, Core can append that history to local Postgres. The authorizer's issued digest is what verification compares.
- There is no sampling file-descriptor monitor. `classifyWritePath` is what a monitor would use so a `/tmp` or `/var/tmp` bind is judged by its backing path. The harness itself does not shadow-mount the host `/tmp`.
- Verification matches fixture effects to gate forwards and to digests the authorizer issued. It does not re-read a site outside this fixture.
- The CA and fixture private keys stay on disk for the run. The privacy scan skips `control/`, `executor/`, `actions/` and `inbox/`. The cycle tests do not pass an evidence root, so a security stop in one test does not stop the later tests.
- The S2 isolation job, and only that job, sets `kernel.apparmor_restrict_unprivileged_userns=0` on an ephemeral GitHub-hosted runner. Production hosts keep the restriction. That job has no secrets. The sysctl is not a production boundary. The required Web check fails unless that job succeeded, so a failed isolation run is not a skipped required check.
- The privacy scan does not read `actions/` or `inbox/`, which hold the executor's request bytes (N-r3-4).
- Live AI acceptance still needs a separate authorization: a provider and model, an owner-held API key, budgets above $0, and hosted execution.

## VM test session

On the host, a Lima guest test session starts with the read-only preflight. It does not install packages or change the guest. `test:vm` runs that script first, then the package tests:

```bash
pnpm --filter @aicaa/s2-action test:vm
```

`scripts/guest/preflight.sh` is the same first step when the session is not the package script. The default `test` script does not run it, so the GitHub isolation job is unchanged. The preflight prints `PASS` or `FAIL` for each check and exits nonzero if any check fails. The guest firewall marker check runs only when that mechanism is installed; until then it prints `SKIP` and continues.
