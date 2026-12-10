# S2 action execution

Local, credential-free action cycle: observe, prepare, authorize, execute once, then verify from the fixture log. No live model, no spend, and no production activation. Rocket Core still supplies spend ceilings, the zero-token budget check, injection screening, usage rows, the core report, status transitions, and the verifier judgment.

## Enforcement

The browser driver is namespace uid 1, inside its own network and pid namespace, and a mount namespace whose root is a private tree. The runtime is a read-only bind of a root-owned tmpfs. The jail bind-mounts only `actions`, `inbox`, `executor` and `control` writable. System libraries, `/lib64` when present, and the node binary are read-only. `/tmp`, `/run`, `/var/tmp`, `/dev/shm` and `/opt/sand-managed` are empty tmpfs mounts, so host unix sockets and host temporary files are not visible. Path-based unix sockets are not limited by a network namespace; the mount mask is what hides them. The gate accepts only an origin-form request target.

The TLS gate is a separate process. It forwards a request only when a one-shot ticket matches the method, absolute URL, exact body bytes, content-type, and the cookie header on the wire. It forwards only `host`, `content-type`, `content-length` and `cookie`, and it refuses `Transfer-Encoding` and the other headers in `REJECTED_HEADERS`. The fixture listens on a mode `0600` unix socket. The CI driver is a Node TLS client in that jail, not Chrome.

The owner signs a payload that includes the action id, the digest, the expiry, the cost, and an owner-chosen nonce. The authorizer accepts that file only when it is owned by the owner uid, creates the ticket with an exclusive write, and records the action id plus the owner nonce so the same approval cannot be issued twice. It accepts only a P-256 public key and rejects a high-S ECDSA signature. Expiry cannot be later than the 120 second action cap. Issue files are accepted only from the authorizer uid. Arm files are accepted only from the executor uid. Consumed tickets are recorded on disk.

## Bodies

The gate replays exact body bytes for any content type. It does not rebuild HTML forms. Tests cover `application/x-www-form-urlencoded` and `application/json`.

## Limitations

- The gate is namespace uid 0 with no capabilities. That uid is the host user, who owns the subordinate id range and can mint any role's files. The host user is the trust boundary.
- Isolation is between the role uids, not between every process that shares the executor uid.
- The confinement harness signs with a synthetic P-256 key, normalized to low-S, so the isolation job can run without a phone. The authorizer accepts only P-256 and rejects a high-S signature, a wrong key, a replay of the same action id and nonce, an expired approval, a digest that does not match the prepared action, an approval for a different action id, and an expiry past the 120 second cap. The harness signer is not the operational owner.
- The approval screen shows the method, origin, path, the content type, the cost, and the expiry. It recomputes the action digest from the bound fields and does not sign on a mismatch. It does not show the raw body or a body size.
- `setInvalidatedByBiometricEnrollment(false)` is deliberate. The key also accepts a device credential, and invalidating it when biometrics change would reject that authenticator.
- The web confirm route keeps its replay record in process memory, keyed by action id and nonce. S2 keeps the same pair as an exclusive on-disk ticket. A process restart clears only the web record. A parity test of the web gate and the S2 verifier is still needed; they currently duplicate the check because the web build does not import this package.
- The confirm route checks the owner signature, then the existing approval id and action hash. It does not yet bind the signature to that approval id and action hash. That binding is required before live S2 wiring.
- Exporting the Keystore public key for registration is part of the owner-coordinated enrollment step. There is no export and no enrollment route in this change.
- The driver jail bind-mounts the system libraries, `/lib64` when present, and the node binary read-only, because the process has to start. `/run`, the host `/tmp`, `/var/tmp`, `/dev/shm` and `/opt/sand-managed` are empty tmpfs mounts. The old root is unmounted. The jail's `/proc` is the holder's pid namespace with `hidepid=2`.
- The runtime lives on a private tmpfs with its own `package.json` and is not writable by the executor. The run directory is mode `0711` under a non-listable temp parent, because subordinate ids cannot traverse `/home/runner`. Only `actions`, `inbox`, `executor` and `control` are writable inside the jail.
- `ip_forward` cannot be cleared inside this user namespace and stays 1. The driver has no route beyond the gate veth, and the fixture has no IP address.
- History, usage, and the verdict live in a mode `0700` directory in the run folder. Nothing is written to Postgres.
- There is no sampling file-descriptor monitor. `classifyWritePath` is what a monitor would use so a `/tmp` or `/var/tmp` bind is judged by its backing path. The harness itself does not shadow-mount the host `/tmp`.
- Verification matches fixture effects to gate forwards and to digests the authorizer issued. It does not re-read a site outside this fixture.
- The CA and fixture private keys stay on disk for the run. The privacy scan skips `control/`, `executor/`, `actions/` and `inbox/`. The cycle tests do not pass an evidence root, so a security stop in one test does not stop the later tests.
- The CI driver is a Node TLS client in the jail, not Chrome.
- The S2 isolation job, and only that job, sets `kernel.apparmor_restrict_unprivileged_userns=0` on an ephemeral GitHub-hosted runner. Production hosts keep the restriction. That job has no secrets. The sysctl is not a production boundary. The required Web check fails unless that job succeeded, so a failed isolation run is not a skipped required check.
- The privacy scan does not read `actions/` or `inbox/`, which hold the executor's request bytes (N-r3-4).
- Live AI acceptance still needs a separate authorization: a provider and model, an owner-held API key, budgets above $0, and hosted execution.
