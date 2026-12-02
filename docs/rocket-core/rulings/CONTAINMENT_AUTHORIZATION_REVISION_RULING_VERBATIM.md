ARCHITECTURE DIRECTOR — CONTAINMENT AUTHORIZATION REVISION

Decision: Replace the blanket restriction against expanding agent permissions, automating containment and delegating configuration changes.

Revised policy

Clayton retains authority to approve consequential operational changes but is not required to execute them personally.

Grok and Cursor may perform authorized containment operations using appropriately scoped access, subject to the following conditions:

1. Read-only inspection may proceed within existing authorized access.
2. Additional permissions may be requested when necessary for an identified operation.
3. Permission grants require Clayton's explicit approval and must follow least-privilege principles.
4. Production configuration changes require prior authorization of the specific change or bounded work package.
5. Before execution, document the current configuration, intended changes, expected impact and rollback procedure.
6. Following execution, verify the resulting configuration and production functionality.
7. Record the changes and supporting evidence.
8. Agents must not independently expand their permissions, modify unrelated settings or bypass established authorization gates.
9. Temporary elevated permissions should be revoked when no longer required.

Where practical, prefer reproducible API-based operations over manual dashboard interaction.

Manual intervention by Clayton should be reserved for operations requiring personal authentication, account-owner privileges, permission grants or actions that cannot safely be delegated.

Immediate action

Review the existing containment checklist and classify each item as:

- Executable using existing authorized access.
- Executable following approval of additional scoped permissions.
- Requiring Clayton's personal intervention.

For any additional permissions required, identify the exact permission, purpose, associated risk and recommended duration.

Consolidate related containment changes into bounded authorization requests rather than requiring separate approval for every routine operation.

Maintain separate Communicator and PM containment authorization gates.

Identify the original restriction in the governing documentation and record this decision as superseding it. Do not leave contradictory instructions active.

This ruling approves the revised authorization model. It does not itself grant credentials, expand permissions or authorize specific production changes.
