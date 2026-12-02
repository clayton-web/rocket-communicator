# ADR-019 — Core-to-communicator service authentication

| Field    | Value                                                                              |
| -------- | ---------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                         |
| Status   | Approved with conditions — Phase 0 basis (D7)                                      |
| Approval | Credential design approved. Implementation is not authorized until Stage 1 writes. |

## Four identities

| Identity             | What it proves                                                      | What it must not prove                                   |
| -------------------- | ------------------------------------------------------------------- | -------------------------------------------------------- |
| Service              | Rocket Core is the caller                                           | That a person may create the task                        |
| Initiating user      | Which person asked                                                  | A raw string the service invents                         |
| Organization         | The single org bound to this credential                             | A caller-selected org that disagrees with the credential |
| Action authorization | The capability, the payload hash, and the communicator's own checks | A bypass because the service is trusted                  |

## Conditions

Server-side storage only. No browser or Android copy. Explicit organization binding. Explicit endpoint scope: initial scope is task accept only, not the whole Owner API. Rotation, revocation, and a lifecycle. TLS. Rate limit where practical. Audit of use. The communicator re-validates organization and authorization and fails closed. Arbitrary user ids from the body are not authority.

The first credential is single-organization. The contract must allow more organization-scoped credentials later.

## In-process call versus HTTP

While Core is a module in the same server process (ADR-001), a direct call to the existing accept application service is simpler than HTTP and avoids a second network hop. The call must still pass the service principal, the initiating user, the organization, and the approved payload through one function that enforces the same checks an HTTP adapter will enforce later. Do not read the communicator database from Core domain code.

HTTP is the shape of the contract at a future process boundary. It is not required for the first in-process slice. Choosing the in-process call does not drop the credential requirements: the principal still has a scope, a lifecycle, and an audit row.

## Timing

Document now. Implement before Stage 1 write execution. Not part of the Phase 0G pure module beyond the types for principal, user, organization, and capability scope.
