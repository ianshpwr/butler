CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    transcript jsonb NOT NULL DEFAULT '[]',
    primary_language text,
    timezone text,
    status text NOT NULL DEFAULT 'in_progress'
);
