-- M3/M4 revisit: enrich extracted records so the dashboard can group them.
--
-- Model change: a deadline is an attribute of a task (tasks.due_at), not a
-- separate record, unless it is a standalone dated event with no action
-- attached — those live in `deadlines`. A task's reminder is tasks.remind_at,
-- materialized as a linked reminders row (task_id FK) so the push worker
-- keeps firing unchanged. Every extracted record carries provenance:
-- source_quote (exact transcript line) + source_session_id.
-- Soft deletes everywhere: deleted_at, never DROP/DELETE.

-- ---------------------------------------------------------------- tasks
ALTER TABLE tasks RENAME COLUMN session_id TO source_session_id;
ALTER TABLE tasks RENAME COLUMN details TO context;
ALTER TABLE tasks ADD COLUMN source_quote text;
ALTER TABLE tasks ADD COLUMN project text;
ALTER TABLE tasks ADD COLUMN priority text NOT NULL DEFAULT 'medium';
ALTER TABLE tasks ADD COLUMN effort text NOT NULL DEFAULT 'medium';
ALTER TABLE tasks ADD COLUMN due_at timestamptz;
ALTER TABLE tasks ADD COLUMN due_at_text text;
ALTER TABLE tasks ADD COLUMN remind_at timestamptz;
ALTER TABLE tasks ADD COLUMN remind_at_text text;
ALTER TABLE tasks ADD COLUMN blocked_by text;
ALTER TABLE tasks ADD COLUMN deleted_at timestamptz;
ALTER TABLE tasks ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

UPDATE tasks SET status = 'todo' WHERE status = 'open';
UPDATE tasks SET status = 'done' WHERE status IN ('completed', 'complete');
UPDATE tasks SET status = 'todo' WHERE status NOT IN ('todo', 'doing', 'blocked', 'done');
ALTER TABLE tasks ALTER COLUMN status SET DEFAULT 'todo';
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check
    CHECK (status IN ('todo', 'doing', 'blocked', 'done'));
ALTER TABLE tasks ADD CONSTRAINT tasks_priority_check
    CHECK (priority IN ('high', 'medium', 'low'));
ALTER TABLE tasks ADD CONSTRAINT tasks_effort_check
    CHECK (effort IN ('quick', 'medium', 'deep'));

CREATE INDEX idx_tasks_active ON tasks (status, priority) WHERE deleted_at IS NULL;
CREATE INDEX idx_tasks_due ON tasks (due_at) WHERE deleted_at IS NULL AND due_at IS NOT NULL;
CREATE INDEX idx_tasks_project ON tasks (project) WHERE deleted_at IS NULL;

-- ------------------------------------------- deadlines (standalone events)
ALTER TABLE deadlines RENAME COLUMN session_id TO source_session_id;
ALTER TABLE deadlines RENAME COLUMN details TO context;
ALTER TABLE deadlines ADD COLUMN source_quote text;
ALTER TABLE deadlines ADD COLUMN deleted_at timestamptz;
ALTER TABLE deadlines ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- ------------------------------------------------------------- reminders
ALTER TABLE reminders RENAME COLUMN session_id TO source_session_id;
ALTER TABLE reminders RENAME COLUMN details TO context;
ALTER TABLE reminders ADD COLUMN source_quote text;
ALTER TABLE reminders ADD COLUMN task_id uuid REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE reminders ADD COLUMN deleted_at timestamptz;
ALTER TABLE reminders ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
-- Manual (dashboard-created) reminders have no source session.
ALTER TABLE reminders ALTER COLUMN source_session_id DROP NOT NULL;

-- ----------------------------------------------------------------- ideas
ALTER TABLE ideas RENAME COLUMN session_id TO source_session_id;
ALTER TABLE ideas RENAME COLUMN details TO context;
ALTER TABLE ideas ADD COLUMN source_quote text;
ALTER TABLE ideas ADD COLUMN deleted_at timestamptz;
ALTER TABLE ideas ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- ---------------------------------------------------------- mood_entries
ALTER TABLE mood_entries RENAME COLUMN session_id TO source_session_id;
ALTER TABLE mood_entries RENAME COLUMN notes TO context;
ALTER TABLE mood_entries ADD COLUMN source_quote text;
ALTER TABLE mood_entries ADD COLUMN deleted_at timestamptz;
ALTER TABLE mood_entries ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- -------------------------------------------------------------- sessions
-- Transcript is the immutable source of truth; extraction is a derived,
-- re-runnable layer with its own status so a failure is never silent.
ALTER TABLE sessions ADD COLUMN extraction_status text NOT NULL DEFAULT 'pending';
ALTER TABLE sessions ADD COLUMN extraction_error text;
ALTER TABLE sessions ADD COLUMN extracted_at timestamptz;
ALTER TABLE sessions ADD COLUMN deleted_at timestamptz;
ALTER TABLE sessions ADD CONSTRAINT sessions_extraction_status_check
    CHECK (extraction_status IN ('pending', 'running', 'done', 'failed', 'skipped'));

-- Best-effort backfill for pre-existing rows.
UPDATE sessions SET extraction_status = 'skipped' WHERE status = 'manual';
UPDATE sessions SET extraction_status = 'done' WHERE status IN ('completed', 'timeout');
