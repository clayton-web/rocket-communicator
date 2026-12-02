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

## Do not

- Create a duplicate owner database inside Rocket Core.
- Treat `OrganizationMembershipRole.OWNER` as a property owner. That enum value is a reserved billing or organizational role.
- Infer an owner identity from an email address without verification.
- Expand Stage 1 into owner management.
- Present `ownerEmail` or `ownerPhone` as a complete owner-person record.

The PM application remains the intended authoritative owner of property-ownership information when that model exists. The missing model is an application capability gap. A future owner capability needs its own PM data-model proposal.

## Stage 1: four different operations

The master document's example sentence mentions "the owner of Hammond." This architecture does not edit that document. Stage 1 must not treat that sentence as one operation. It is four:

| Operation                               | Stage 1                                                                                                                      |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Resolve the property                    | Supported through the PM read capability when a property id is verified                                                      |
| Record a task that involves the owner   | Supported as communicator task text. The words "the owner" are part of the task, not an owner id                             |
| Retrieve available owner contact fields | Only if a read capability returns `ownerEmail` or `ownerPhone`. Report the field as a contact string, not as a person record |
| Resolve a verified owner-person entity  | Unavailable. Say so. Do not invent an id                                                                                     |

Honest confirmation when contact fields are missing: "The property was linked. No verified owner record is available. Owner email and phone were not returned." Do not say "the owner is …" from an unverified address.
