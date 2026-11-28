# PM owner-person record

Ruling 4.4. The master document's ownership matrix names "owner records" as Rocket PM's authority when those records exist. It does not mean the record is already implemented.

## What was found

In public `rocket-pm-dashboard` `prisma/schema.prisma` at `886ddbd`:

- `Property.ownerEmail` and `Property.ownerPhone` are optional strings on the property. They are not a person entity, have no id of their own, and are not a foreign key.
- `OrganizationMembershipRole.OWNER` is documented as reserved for a future SaaS or billing organization owner. The comment says it is not the Rocket Logic operator and it is not a property owner.
- `TenancyContact` is a person on a tenancy (tenant and related contacts), not the property owner.
- No `Owner`, `PropertyOwner`, or `Landlord` model was found by name search.

The context API documents the same gap: there is no owner id, and phone matching is unsupported (`docs/pm-context-integration.md`).

The private May 2026 schema has no property model and no owner-person model.

Communicator `Recipient` is an external contact with a free-text `relationshipLabel`. It is not a PM owner record (`packages/db/prisma/schema.prisma`).

## Conclusion

An authoritative owner-person record is missing from the repositories reviewed. Ownership is a pair of contact strings on `Property`. That is a capability gap.

Rocket Core will not create an owner table to fill the gap. Stage 1 does not add owner management. A follow-up that says "the owner of Hammond" may display `ownerEmail` only as text returned by a future read capability. It must not invent an owner id.
