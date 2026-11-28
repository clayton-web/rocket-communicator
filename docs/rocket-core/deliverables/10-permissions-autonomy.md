# 10. Permission and autonomy model

§16 and §17. ADR-008. ADR-014.

**Treatment:** the level enum and the pure `authorize` function are implement now in the first code slice. Grants in a database are foundational contract only now. Levels 3 and 4 are defer.

| Level | Name                 | Stages 1–3                                                     |
| ----- | -------------------- | -------------------------------------------------------------- |
| 0     | Observe              | PM reads                                                       |
| 1     | Prepare              | Interpretation, drafts, proposed records                       |
| 2     | Approved execution   | Task accept, maintenance create, entity commit used by a write |
| 3     | Authorized autonomy  | Not granted                                                    |
| 4     | Conditional autonomy | Not granted                                                    |

A grant names organization, actor, capability id, and maximum level. It cannot exceed the capability's ceiling. Default is no grant.

Scope dimensions from §17 (organization, user, role, property, application, capability, record, action, financial threshold, workflow, time limit) are in the contract. Stage 1 fills organization, actor, capability, and action. Property-level grants are defer until PM tells Core which properties the actor may see. Until then, PM's own credential and query scope are the property boundary, and Core does not widen them.

Approval is a hash of the validated parameters. Editing the property id or the maintenance text after approval requires a new approval (§17).

Communicator Owner sessions and recipient capability tokens stay where they are (`docs/SECURITY_AND_PRIVACY.md`). They are not Core grants. A recipient link cannot open a Core session.

Core's allow decision is necessary and not sufficient. The application enforces its own authorization on the call (§16).
