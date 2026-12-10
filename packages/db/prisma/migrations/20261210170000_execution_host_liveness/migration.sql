-- Execution-host liveness and per-slot task runs.
-- Additive. Does not alter core_request, core_execution, or core_usage_record.

CREATE TABLE "execution_host_liveness" (
    "worker_id" VARCHAR(64) NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,
    "graceful_stop_at" TIMESTAMPTZ(3),
    "slot_count" INTEGER NOT NULL,
    "busy_slots" INTEGER NOT NULL,
    "waiting_tasks" INTEGER NOT NULL,

    CONSTRAINT "execution_host_liveness_pkey" PRIMARY KEY ("worker_id")
);

CREATE TABLE "execution_task_run" (
    "id" VARCHAR(64) NOT NULL,
    "worker_id" VARCHAR(64) NOT NULL,
    "task_id" VARCHAR(64) NOT NULL,
    "slot_index" INTEGER,
    "status" VARCHAR(32) NOT NULL,
    "capability_id" VARCHAR(128) NOT NULL,
    "provider" VARCHAR(64),
    "model_id" VARCHAR(128),
    "profile_dir" VARCHAR(512) NOT NULL,
    "run_dir" VARCHAR(512) NOT NULL,
    "uid_start" INTEGER NOT NULL,
    "uid_count" INTEGER NOT NULL,
    "stop_reason" VARCHAR(64),
    "restarted_from" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "execution_task_run_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "execution_task_run_worker_status_idx" ON "execution_task_run"("worker_id", "status");
