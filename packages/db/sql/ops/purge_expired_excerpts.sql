-- Operator excerpt purge (D078 / D082). Not a Prisma migration.
-- Clears TemporaryCommunicationExcerpt content whose concrete purgeAt has passed.
-- Safe to repeat. Does not delete CommunicationEvent rows or Gmail mailbox copies.
-- Run only with explicit production authorization. This repository change does not execute it.

UPDATE temporary_communication_excerpts
SET
  content = '',
  byte_length = 0,
  purged_at = NOW(),
  updated_at = NOW()
WHERE purged_at IS NULL
  AND purge_at <= NOW();
