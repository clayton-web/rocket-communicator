-- Daily conversation-retention purge (review F1). NOT a Prisma migration.
--
-- Run once, by the owner, at production activation, after migration
-- 20261216120000_core_retention_activation is applied. It is kept out of
-- prisma/migrations because local and CI PostgreSQL 17 have no pg_cron, and
-- enabling an extension on the hosted database is an owner-approved change.
--
-- Accountable owner: Clayton Beckler. Actor recorded on every run:
-- pg_cron:core-retention-daily. Schedule: 10:15 UTC daily (3:15 AM PT, UTC-7).
-- Each underlying call writes one conversation_text_purged audit event, which
-- verifyConversationPurge can check. Cost: none (Supabase Pro includes pg_cron).

-- 1. Enable the extension (Supabase installs it into pg_catalog / schema cron).
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- 2. Schedule the job. cron.schedule with an existing name replaces that job.
SELECT cron.schedule(
    'core-retention-daily',
    '15 10 * * *',
    $job$SELECT * FROM public."core_purge_all_expired_conversation_text"('pg_cron:core-retention-daily')$job$
);

-- 3. Verify (read-only).
SELECT jobid, jobname, schedule, command, active FROM cron.job WHERE jobname = 'core-retention-daily';

-- 4. One supervised run now, attributed to the owner (expect 0 rows redacted
--    while no conversation text is older than 90 days):
-- SELECT * FROM public."core_purge_all_expired_conversation_text"('activation:clayton');

-- Weekly check (read-only):
-- SELECT status, start_time, end_time, return_message FROM cron.job_run_details
--  WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'core-retention-daily')
--  ORDER BY start_time DESC LIMIT 7;

-- Rollback (stops the schedule; leaves the extension and the functions):
-- SELECT cron.unschedule('core-retention-daily');
