# S2 action execution

Local, credential-free action cycle for Rocket Communicator. No network services, no AI calls, and no spend.

The cycle is observe, prepare, authorize, execute once, then verify from the fixture log. Rocket Core supplies spend ceilings, budget checks, injection screening, usage rows, the core report, status transitions, and the verifier judgment. This package does not add a route, a database, or a deployment.

## HTTPS enforcement

Phase 1 showed this is feasible without trusting a certificate system-wide.

The browser driver runs as its own uid in its own network, mount, and pid namespace. The only address it can route to is a TLS gate. The fixture listens on a mode `0600` unix socket, not on an IP address. User namespaces here cannot clear `ip_forward` (it stayed `1`); that does not matter, because there is no fixture address to route to. A direct TCP attempt returns `ENETUNREACH`. Headless Chrome in that namespace reported `net::ERR_ADDRESS_UNREACHABLE` and produced no effect. A ticketless request is refused by the gate. Replaying the nonce is refused. The gate process runs with every capability dropped, so it can read group-owned control files and cannot read the owner key.

## Bodies

The gate binds and replays exact body bytes for any content type. It does not rebuild HTML forms. Tests cover `application/x-www-form-urlencoded` and `application/json`. The digest covers method, absolute URL, body hash, the exact content-type, and the hash of the cookie header on the wire.

## Isolation

Executor, authorizer, owner, and imitator are distinct uids in one user namespace. Issue files are accepted only from the authorizer uid. Arm files are accepted only from the executor uid. Cancel files are accepted only from the authorizer or the executor. The owner key is mode `0400` and is not readable by the executor, the authorizer, a nested user namespace, or the capability-less gate.

## Limits

- The gate is the trusted enforcement process. It is namespace uid 0 with no capabilities.
- Role separation is between those uids, not between every process that might share the executor uid.
- The owner signs the action digest. The raw body stays in a mode `0600` file.
- History and usage use the existing Rocket Core shapes and are written in the run directory. Nothing is written to Postgres.
- A sampling file-descriptor monitor is not the security boundary. `classifyWritePath` rewrites a `/tmp` or `/var/tmp` bind mount to its backing path and allows the write only when that path is inside the run directory. A tmpfs `/tmp` stays outside. The harness keeps each run in its own directory under the system temp directory and does not shadow-mount `/tmp`.
- Live AI acceptance still needs a separate authorization: a provider and model, an owner-held key, budgets above $0, and hosted execution. This package does not do that.
