# S2 action execution

Local, credential-free action cycle: observe, prepare, authorize, execute once, then verify from the fixture log. No live model, no spend, and no production activation. Rocket Core still supplies spend ceilings, the zero-token budget check, injection screening, usage rows, the core report, status transitions, and the verifier judgment.

## Enforcement

The browser driver is namespace uid 1, inside its own network and pid namespace, and a mount namespace whose root is a private tree. That tree bind-mounts the runtime and the run directory read-write, and the system libraries read-only. `/tmp`, `/run`, `/var/tmp`, `/dev/shm` and `/opt/sand-managed` are empty tmpfs mounts, so host unix sockets and host temporary files are not visible. Path-based unix sockets are not limited by a network namespace; the mount mask is what hides them.

The TLS gate is a separate process. It forwards a request only when a one-shot ticket matches the method, absolute URL, exact body bytes, content-type, and the cookie header on the wire. It forwards only `host`, `content-type`, `content-length` and `cookie`, and it refuses `Transfer-Encoding` and the other headers in `REJECTED_HEADERS`. The fixture listens on a mode `0600` unix socket. The CI driver is a Node TLS client in that jail, not Chrome.

The owner signs a payload that includes the action id, the digest, the expiry, the cost, and an owner-chosen nonce. The authorizer accepts that file only when it is owned by the owner uid, creates the ticket with an exclusive write, and records the signature hash so the same approval cannot be issued twice. Expiry cannot be later than the 120 second action cap. Issue files are accepted only from the authorizer uid. Arm files are accepted only from the executor uid. Consumed tickets are recorded on disk.

## Bodies

The gate replays exact body bytes for any content type. It does not rebuild HTML forms. Tests cover `application/x-www-form-urlencoded` and `application/json`.

## Limitations

- The gate is namespace uid 0 with no capabilities. That uid is the host user, who owns the subordinate id range and can mint any role's files. The host user is the trust boundary.
- Isolation is between the role uids, not between every process that shares the executor uid.
- The owner is simulated. The harness generates the key and the owner role signs the prepared request. It is not a human approval channel, and it does not show the raw body.
- The driver jail still contains the system libraries and the node binary, read-only, because the process has to start. It does not contain `/run`, the host `/tmp`, or `/opt/sand-managed`.
- `ip_forward` cannot be cleared inside this user namespace and stays 1. The driver has no route beyond the gate veth, and the fixture has no IP address.
- History, usage, and the verdict live in a mode `0700` directory in the run folder. Nothing is written to Postgres.
- There is no sampling file-descriptor monitor. `classifyWritePath` is what a monitor would use so a `/tmp` or `/var/tmp` bind is judged by its backing path. The harness itself does not shadow-mount the host `/tmp`.
- Verification matches fixture effects to gate forwards and to digests the authorizer issued. It does not re-read the upstream site outside this fixture.
- The GitHub Actions job sets `kernel.apparmor_restrict_unprivileged_userns=0` on the ephemeral runner so unprivileged user namespaces can start. That does not change the repository or GitHub settings. It needs the owner's sign-off.
- Live AI acceptance still needs a separate authorization: a provider and model, an owner-held API key, budgets above $0, and hosted execution.
