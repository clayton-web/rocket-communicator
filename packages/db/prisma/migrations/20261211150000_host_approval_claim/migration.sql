-- Host claim of an owner-decided approval. One task, one use.
-- Additive. Do not apply this migration to a hosted database.

ALTER TABLE "core_approval" ADD COLUMN "host_claimed_task_id" VARCHAR(64);
