-- Optional Recipient phone for Messages Intelligence matching.
-- Additive. Does not rewrite existing Recipient rows. Local and CI Postgres only.
-- Do not apply to a hosted database without separate approval.

ALTER TABLE "recipients" ADD COLUMN "phone" VARCHAR(32);
ALTER TABLE "recipients" ADD COLUMN "phone_normalized" VARCHAR(16);

CREATE INDEX "recipients_organization_id_phone_normalized_idx"
    ON "recipients"("organization_id", "phone_normalized");
