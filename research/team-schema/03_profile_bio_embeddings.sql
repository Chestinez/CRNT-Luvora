-- Optional For You experiment on existing public profile bios. Requires pgvector.
-- Apply after 01_matching_and_discovery.sql in a development database.
BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE user_embeddings (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text_category text NOT NULL CHECK (btrim(text_category) <> ''),
  text_role text NOT NULL CHECK (text_role = 'self'),
  embedding_model text NOT NULL CHECK (btrim(embedding_model) <> ''),
  embedding_version text NOT NULL CHECK (btrim(embedding_version) <> ''),
  embedding vector(384) NOT NULL,
  source_text_hash text NOT NULL CHECK (source_text_hash ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, text_category, text_role, embedding_model, embedding_version)
);

ALTER TABLE interaction_events
  ADD COLUMN target_bio_hash text CHECK (
    target_bio_hash IS NULL OR (
      target_bio_hash ~ '^[0-9a-f]{64}$'
      AND event_type IN ('profile_saved', 'connection_requested')
    )
  );

CREATE INDEX romantic_bio_history_idx
  ON interaction_events (viewer_id, created_at DESC, target_user_id)
  WHERE event_context = 'romantic' AND target_bio_hash IS NOT NULL
    AND event_type IN ('profile_saved', 'connection_requested');

COMMIT;
