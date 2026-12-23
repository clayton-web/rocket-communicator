-- Professional Contact Intelligence core (Director Direction 04, Dec 22, 2026).
-- Additive. Does not alter recipients or other existing domain tables.
-- Timestamped after 20261222140000 so it sequences cleanly after the unmerged
-- recipient_phone migration. Local and CI Postgres only. Do not apply to a
-- hosted database without separate approval.
--
-- D006 / D166 deny-by-default. RLS enabled. No permissive policy.
-- Allow a deterministic lookup execution method without changing existing methods.

ALTER TABLE "core_execution" DROP CONSTRAINT "core_execution_method_check";
ALTER TABLE "core_execution" ADD CONSTRAINT "core_execution_method_check" CHECK (
    "method" IN ('browser-deterministic', 'browser-ai', 'deterministic-lookup')
);

CREATE TABLE "ci_party" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "party_kind" VARCHAR(32) NOT NULL,
    "display_name" VARCHAR(256) NOT NULL,
    "name_normalized" VARCHAR(256) NOT NULL,
    "recipient_id" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_party_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_party_kind_check" CHECK ("party_kind" IN ('person', 'organization'))
);
CREATE INDEX "ci_party_organization_id_name_normalized_idx"
    ON "ci_party"("organization_id", "name_normalized");
CREATE INDEX "ci_party_organization_id_recipient_id_idx"
    ON "ci_party"("organization_id", "recipient_id");

CREATE TABLE "ci_contact_method" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "party_id" VARCHAR(64) NOT NULL,
    "method_kind" VARCHAR(16) NOT NULL,
    "value_raw" VARCHAR(320) NOT NULL,
    "value_normalized" VARCHAR(320) NOT NULL,
    "verification_status" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_contact_method_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_contact_method_kind_check" CHECK ("method_kind" IN ('email', 'phone', 'other'))
);
CREATE UNIQUE INDEX "ci_contact_method_org_party_kind_value_key"
    ON "ci_contact_method"("organization_id", "party_id", "method_kind", "value_normalized");
CREATE INDEX "ci_contact_method_organization_id_value_normalized_idx"
    ON "ci_contact_method"("organization_id", "value_normalized");

CREATE TABLE "ci_property" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "canonical_key" VARCHAR(256) NOT NULL,
    "address_normalized" VARCHAR(512) NOT NULL,
    "civic_number" VARCHAR(32),
    "street_name" VARCHAR(128),
    "street_suffix" VARCHAR(32),
    "city" VARCHAR(128),
    "province" VARCHAR(32),
    "postal_code" VARCHAR(16),
    "operational_status" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_property_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_property_operational_status_check" CHECK (
        "operational_status" IN ('unknown', 'under_management', 'not_under_management', 'awaiting_buildium')
    )
);
CREATE UNIQUE INDEX "ci_property_organization_id_canonical_key_key"
    ON "ci_property"("organization_id", "canonical_key");
CREATE INDEX "ci_property_organization_id_civic_number_street_name_idx"
    ON "ci_property"("organization_id", "civic_number", "street_name");

CREATE TABLE "ci_unit" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "property_id" VARCHAR(64) NOT NULL,
    "unit_key" VARCHAR(64) NOT NULL,
    "unit_label" VARCHAR(64) NOT NULL,
    "operational_occupancy_status" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_unit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_unit_occupancy_check" CHECK (
        "operational_occupancy_status" IN ('unknown', 'occupied', 'vacant', 'awaiting_buildium')
    )
);
CREATE UNIQUE INDEX "ci_unit_organization_id_property_id_unit_key_key"
    ON "ci_unit"("organization_id", "property_id", "unit_key");

CREATE TABLE "ci_external_identity" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "entity_type" VARCHAR(32) NOT NULL,
    "entity_id" VARCHAR(64) NOT NULL,
    "source_system" VARCHAR(32) NOT NULL,
    "external_id" VARCHAR(256) NOT NULL,
    "alias_slug" VARCHAR(256),
    "verified_basis" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_external_identity_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ci_external_identity_org_source_type_external_key"
    ON "ci_external_identity"("organization_id", "source_system", "entity_type", "external_id");
CREATE INDEX "ci_external_identity_organization_id_entity_type_entity_id_idx"
    ON "ci_external_identity"("organization_id", "entity_type", "entity_id");

CREATE TABLE "ci_document" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "source_system" VARCHAR(32) NOT NULL,
    "drive_file_id" VARCHAR(128),
    "drive_link" VARCHAR(512),
    "dropbox_sign_request_id" VARCHAR(64),
    "document_type" VARCHAR(64) NOT NULL,
    "completion_date" VARCHAR(10),
    "effective_date" VARCHAR(10),
    "term_start" VARCHAR(10),
    "term_end" VARCHAR(10),
    "term_type" VARCHAR(32),
    "audit_trail_status" VARCHAR(32) NOT NULL,
    "is_duplicate_ignored" BOOLEAN NOT NULL DEFAULT false,
    "duplicate_of_document_id" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_document_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_document_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
CREATE INDEX "ci_document_organization_id_sha256_idx" ON "ci_document"("organization_id", "sha256");
CREATE INDEX "ci_document_organization_id_drive_file_id_idx"
    ON "ci_document"("organization_id", "drive_file_id");
CREATE UNIQUE INDEX "ci_document_org_sha256_canonical_key"
    ON "ci_document"("organization_id", "sha256")
    WHERE "is_duplicate_ignored" = false;
CREATE UNIQUE INDEX "ci_document_org_drive_file_id_key"
    ON "ci_document"("organization_id", "drive_file_id")
    WHERE "drive_file_id" IS NOT NULL;

CREATE TABLE "ci_relationship" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "party_id" VARCHAR(64),
    "property_id" VARCHAR(64),
    "unit_id" VARCHAR(64),
    "document_id" VARCHAR(64),
    "relationship_role" VARCHAR(32) NOT NULL,
    "temporal_status" VARCHAR(16) NOT NULL,
    "contractual_verification" VARCHAR(64) NOT NULL,
    "operational_verification" VARCHAR(64) NOT NULL,
    "completion_date" VARCHAR(10),
    "term_start" VARCHAR(10),
    "term_end" VARCHAR(10),
    "term_type" VARCHAR(32),
    "is_latest_contractual" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_relationship_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_relationship_temporal_check" CHECK ("temporal_status" IN ('current', 'historical'))
);
CREATE INDEX "ci_relationship_organization_id_party_id_idx"
    ON "ci_relationship"("organization_id", "party_id");
CREATE INDEX "ci_relationship_organization_id_property_id_unit_id_idx"
    ON "ci_relationship"("organization_id", "property_id", "unit_id");

CREATE TABLE "ci_field_evidence" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "entity_type" VARCHAR(32) NOT NULL,
    "entity_id" VARCHAR(64) NOT NULL,
    "field_name" VARCHAR(64) NOT NULL,
    "observed_value" VARCHAR(512),
    "source_system" VARCHAR(32) NOT NULL,
    "source_ref" VARCHAR(256),
    "document_id" VARCHAR(64),
    "verification_status" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_field_evidence_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ci_field_evidence_org_entity_field_source_key"
    ON "ci_field_evidence"("organization_id", "entity_type", "entity_id", "field_name", "source_system", "source_ref");
CREATE INDEX "ci_field_evidence_organization_id_entity_type_entity_id_idx"
    ON "ci_field_evidence"("organization_id", "entity_type", "entity_id");

CREATE TABLE "ci_conflict" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "entity_type" VARCHAR(32) NOT NULL,
    "entity_id" VARCHAR(64) NOT NULL,
    "field_name" VARCHAR(64) NOT NULL,
    "left_value" VARCHAR(512),
    "right_value" VARCHAR(512),
    "summary" VARCHAR(512) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_conflict_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_conflict_status_check" CHECK ("status" IN ('open', 'resolved'))
);
CREATE INDEX "ci_conflict_organization_id_entity_type_entity_id_idx"
    ON "ci_conflict"("organization_id", "entity_type", "entity_id");

CREATE TABLE "ci_ingest_run" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "provider" VARCHAR(64) NOT NULL,
    "cursor_key" VARCHAR(256),
    "last_status" VARCHAR(32) NOT NULL,
    "stats_json" JSONB,
    "last_run_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ci_ingest_run_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ci_ingest_run_organization_id_provider_key"
    ON "ci_ingest_run"("organization_id", "provider");

ALTER TABLE "ci_party" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_contact_method" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_property" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_unit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_external_identity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_document" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_relationship" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_field_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_conflict" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ci_ingest_run" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "ci_party" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_contact_method" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_property" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_unit" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_external_identity" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_document" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_relationship" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_field_evidence" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_conflict" FROM PUBLIC;
REVOKE ALL ON TABLE "ci_ingest_run" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rocket_runner') THEN
        REVOKE ALL ON TABLE "ci_party" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_contact_method" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_property" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_unit" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_external_identity" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_document" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_relationship" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_field_evidence" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_conflict" FROM rocket_runner;
        REVOKE ALL ON TABLE "ci_ingest_run" FROM rocket_runner;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_authorizer') THEN
        REVOKE ALL ON TABLE "ci_party" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_contact_method" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_property" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_unit" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_external_identity" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_document" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_relationship" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_field_evidence" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_conflict" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "ci_ingest_run" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
    END IF;
END $$;
