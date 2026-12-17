-- Conversation v2 (Director ruling, Dec 16 2026): worker answers (action step6_answer)
-- may be up to 8,000 characters. Every other audit note stays at 2,000, enforced by the
-- replacement check constraint below and by the repository.
--
-- Widening a VARCHAR in PostgreSQL changes only the column's type modifier: no table
-- rewrite, no data change, no index rebuild. The replacement check is added NOT VALID and
-- then validated, so existing rows (all at most 2,000 characters) are checked without a
-- long exclusive lock. Retention purge functions write a short marker into the same
-- column and are unaffected. Nothing reads the old constraint by name.
ALTER TABLE "core_audit_event" ALTER COLUMN "note" TYPE VARCHAR(8000);

ALTER TABLE "core_audit_event" DROP CONSTRAINT "core_audit_event_note_len_check";

ALTER TABLE "core_audit_event"
  ADD CONSTRAINT "core_audit_event_note_len_check" CHECK (
    char_length("note") <= 2000
    OR ("action" = 'step6_answer' AND char_length("note") <= 8000)
  ) NOT VALID;

ALTER TABLE "core_audit_event" VALIDATE CONSTRAINT "core_audit_event_note_len_check";
