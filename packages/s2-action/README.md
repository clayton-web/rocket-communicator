# S2 action execution

Local, credential-free action cycle: observe, prepare, authorize, execute once, then verify from the fixture log. No live model, no spend, and no production activation. Rocket Core still supplies spend ceilings, the zero-token budget check, injection screening, usage rows, the core report, status transitions, and the verifier judgment.

## Enforcement

The browser driver is namespace uid 1, inside its own network and pid namespace, and a mount namespace whose root is a private tree. The runtime is a read-only bind of a root-owned tmpfs. The jail bind-mounts only `actions`, `inbox`, `executor` and `control` writable. System libraries, `/lib64` when present, the node binary, the Playwright package, and the Chromium directory are read-only. `/tmp`, `/run`, `/var/tmp`, `/dev/shm` and `/opt/sand-managed` are empty tmpfs mounts, so host unix sockets and host temporary files are not visible. Path-based unix sockets are not limited by a network namespace; the mount mask is what hides them. The gate accepts only an origin-form request target.

The TLS gate is a separate process. It forwards a request only when a one-shot ticket matches the method, absolute URL, exact body bytes, content-type, and the cookie header on the wire. It forwards only `host`, `content-type`, `content-length` and `cookie`, and it refuses `Transfer-Encoding` and the other headers in `REJECTED_HEADERS`. The fixture listens on a mode `0600` unix socket. The driver is headless Chromium from this package's Playwright (`playwright-core` 1.62). The profile pins the SPKI of the gate certificate minted for the run by the S2 test CA. Chromium's built-in public root store is still present. The gate is the only reachable host, so those roots are not an egress path. A page fetch or form submit is abort-captured, and the one continued POST is the authorized replay. A WebSocket is closed in the browser and is not connected to the gate. A service-worker fetch that the route does not see can still reach the gate, which refuses it. The browser netns drops every egress except TCP to the gate, so there is no direct DNS or other TCP path, and the mount mask still hides host sockets. `gate.log` and `fixture.log` are not mounted into the jail. The inner process reads them.

The owner signs a payload that includes the action id, the digest, the expiry, the cost, and an owner-chosen nonce. The authorizer accepts that file only when it is owned by the owner uid, creates the ticket with an exclusive write, and records the signature hash so the same approval cannot be issued twice. Expiry cannot be later than the 120 second action cap. Issue files are accepted only from the authorizer uid. Arm files are accepted only from the executor uid. Consumed tickets are recorded on disk.

## Bodies

The gate replays exact body bytes for any content type. It does not rebuild HTML forms. Tests cover `application/x-www-form-urlencoded` and `application/json`.

## Limitations

- The gate is namespace uid 0 with no capabilities. That uid is the host user, who owns the subordinate id range and can mint any role's files. The host user is the trust boundary.
- Isolation is between the role uids, not between every process that shares the executor uid.
- The owner is simulated. The harness generates the key and the owner role signs the prepared request. It is not a human approval channel, and it does not show the raw body.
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
