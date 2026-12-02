# 20. Estimated implementation complexity and dependencies

Estimates describe how invasive the change is, not a schedule. **Treatment:** planning only.

| Slice                 | What changes                                                                                | Depends on                                    | Risk if skipped                                 |
| --------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------- |
| Phase 0 pure module   | New package, no schema, no route. Small and local                                           | ADR-001, ADR-015 as a merge rule              | Agents will keep inventing contracts            |
| PM rename of the stub | One client file, type union, doc. Small, other repository                                   | ADR-011, check for stored `rocket-core` links | The next PM change "wires Core" backwards       |
| Branch protection     | GitHub setting. No code                                                                     | Owner                                         | The next merge can deploy the communicator      |
| Stage 1 read path     | Adapter plus development credential. Medium, two repos                                      | ADR-016, ADR-017                              | Property links are fictional                    |
| Stage 1 task confirm  | Caller for the existing accept route. Medium. Needs a server credential that does not exist | Communicator security review                  | Core cannot create the authoritative task       |
| Stage 1 persistence   | Core tables in deliverable 5. Medium migration, one database                                | ADR-015, ADR-013                              | Restart loses the conversation                  |
| Stage 2 reads         | New PM read scope. Medium                                                                   | Stage 1 link quality                          | Answers will over-claim what v1 context returns |
| Stage 3 command       | New PM write, idempotency, audit. The largest slice                                         | ADR-010 and the safeguard rehearsal           | Duplicate work orders                           |

Communicator constitution amendments are not in any slice above. If a later slice needs memory inside the first-pass prompt, that amendment becomes its own dependency and blocks that slice.

Inspection, Buildium writes, commercial PWA UI, and reminder delivery are not dependencies of the demonstration.
