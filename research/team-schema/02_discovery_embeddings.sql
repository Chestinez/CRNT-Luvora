-- Optional semantic ranking for Discovery stories. Requires pgvector.
-- Apply after 01_matching_and_discovery.sql when the story ranker uses vectors.
BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE discovery_post_embeddings (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  model text NOT NULL CHECK (btrim(model) <> ''),
  version text NOT NULL CHECK (btrim(version) <> ''),
  source_hash text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  embedding vector(384) NOT NULL,
  PRIMARY KEY (post_id, model, version)
);

COMMIT;
