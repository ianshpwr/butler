CREATE TABLE IF NOT EXISTS user_settings (
    user_id uuid PRIMARY KEY,
    notify_tasks boolean NOT NULL DEFAULT true,
    notify_deadlines boolean NOT NULL DEFAULT true,
    notify_reminders boolean NOT NULL DEFAULT true,
    notify_ideas boolean NOT NULL DEFAULT true,
    notify_mood boolean NOT NULL DEFAULT true,
    quiet_hours_enabled boolean NOT NULL DEFAULT false,
    quiet_start time,
    quiet_end time,
    timezone text NOT NULL DEFAULT 'Asia/Kolkata',
    custom_categories text[] NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Deadlines can also fire a push when they come due.
ALTER TABLE deadlines ADD COLUMN IF NOT EXISTS notified_at timestamptz;

-- Reminder recurrence: none | daily | weekly | custom (every recurrence_days days).
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS recurrence text NOT NULL DEFAULT 'none';
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS recurrence_days integer;
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'voice';

-- Tags (custom categories) on every record type.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE deadlines ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE ideas ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE mood_entries ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
