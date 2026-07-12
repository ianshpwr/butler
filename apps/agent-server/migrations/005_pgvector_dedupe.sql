CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS embedding vector(768);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS mention_count integer NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS last_mentioned_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS merged_session_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE ideas ADD COLUMN IF NOT EXISTS embedding vector(768);
ALTER TABLE ideas ADD COLUMN IF NOT EXISTS mention_count integer NOT NULL DEFAULT 1;
ALTER TABLE ideas ADD COLUMN IF NOT EXISTS last_mentioned_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE ideas ADD COLUMN IF NOT EXISTS merged_session_ids uuid[] NOT NULL DEFAULT '{}';
