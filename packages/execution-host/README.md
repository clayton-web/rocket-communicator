# Execution host

Portable worker for Rocket Core. One process constructs `createDurableExecutionCoordinator`, claims queued tasks, and runs each task in its own slot.

Fixture mode uses an in-memory queue and an in-process Postgres. It does not read a database URL, start a browser, or send mail.

```bash
pnpm --filter @aicaa/db generate
pnpm --filter @aicaa/execution-host build
node packages/execution-host/dist/cli.js --fixture --once --slots 2
```

Docker, from the repository root, after the lockfile is installed:

```bash
docker compose -f packages/execution-host/docker-compose.yml up --build
```

The image command is `node dist/cli.js --fixture --once --slots 2`. The compose file caps the container at 4 CPUs and 6 GB of RAM, matching the guest. It does not create the 40 GB disk and it does not set `ROCKET_EXECUTION_DATABASE_URL`.

Live mode is not the default and requires `--worker-id` and `--org`. The process reads the Postgres URL from the environment variable named by `--database-url-env` (default `ROCKET_EXECUTION_DATABASE_URL`), then deletes that variable before any child starts. Put the value in the guest's root-owned `0600` file and export it into the process. Do not pass the URL on the command line. Without `--once`, the process keeps polling until SIGINT or SIGTERM.

`stop_everything`, `kill`, and shutdown insert one row in `execution_org_stop` for the organization. While that row exists, no worker claims or launches consequential tasks. Heartbeats do not remove it, and the host has no resume command. Any SIGTERM or planned restart latches the org stop, so work stays paused until the owner resumes it.

Resuming after a stop takes both manual steps, and either clear requires a signed owner ruling. Delete the organization's stop row:

```sql
DELETE FROM execution_org_stop WHERE organization_id = '<organization>';
```

And clear that worker's `graceful_stop_at`, the statement in `docs/DEPLOYMENT.md`:

```sql
UPDATE execution_host_liveness
SET graceful_stop_at = NULL
WHERE worker_id = '<worker-id>'
  AND graceful_stop_at IS NOT NULL;
```

Starting again under a new worker id takes the place of the second statement. The organization stop row still has to be deleted.
