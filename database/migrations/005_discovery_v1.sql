CREATE TABLE discovery_settings (
  viewer_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  reset_through bigint NOT NULL DEFAULT 0
);
CREATE TABLE discovery_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,
  topic text,
  event_type text NOT NULL CHECK (event_type IN (
    'IMPRESSION','OPEN','LIKE','UNLIKE','SAVE','UNSAVE','MORE_LIKE_THIS',
    'NOT_INTERESTED','HIDE','FOLLOW_TOPIC','UNFOLLOW_TOPIC','LESS_TOPIC','CLEAR_LESS_TOPIC'
  )),
  request_id uuid,
  position integer,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(viewer_id, event_id),
  CHECK ((post_id IS NULL) <> (topic IS NULL)),
  CHECK ((event_type IN ('FOLLOW_TOPIC','UNFOLLOW_TOPIC','LESS_TOPIC','CLEAR_LESS_TOPIC')) = (topic IS NOT NULL)),
  CHECK (event_type <> 'IMPRESSION' OR (request_id IS NOT NULL AND position > 0))
);
CREATE INDEX discovery_events_viewer_seq ON discovery_events (viewer_id, seq);
CREATE UNIQUE INDEX discovery_impression_once ON discovery_events (viewer_id, request_id, post_id)
  WHERE event_type = 'IMPRESSION';

CREATE TABLE discovery_post_embeddings (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  model text NOT NULL,
  version text NOT NULL,
  source_hash text NOT NULL,
  embedding vector(384) NOT NULL,
  PRIMARY KEY (post_id, model, version)
);

CREATE TABLE discovery_snapshots (
  id uuid PRIMARY KEY,
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  items jsonb NOT NULL
);
CREATE INDEX discovery_snapshots_expiry ON discovery_snapshots (expires_at);

CREATE TABLE discovery_deliveries (
  snapshot_id uuid NOT NULL REFERENCES discovery_snapshots(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  PRIMARY KEY (snapshot_id, position)
);
