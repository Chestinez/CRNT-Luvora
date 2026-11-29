-- PostgreSQL target schema for the team's ERD.
-- Requires existing UUID keys on users(id), posts(id), and relationships(id),
-- plus existing profiles and user_preferences keyed by user_id.
-- Apply once on a development copy of the ERD schema.
BEGIN;

-- profiles.bio is the existing public introduction. The match settings
-- below come from explicit choices in the profile and preferences forms.
ALTER TABLE profiles
  ADD COLUMN region_code text CHECK (btrim(region_code) <> ''),
  ADD COLUMN relationship_goal text CHECK (btrim(relationship_goal) <> ''),
  ADD COLUMN is_discoverable boolean NOT NULL DEFAULT false,
  ADD COLUMN allow_behavioural_personalization boolean NOT NULL DEFAULT false;

ALTER TABLE user_preferences
  ADD COLUMN preferred_regions text[] NOT NULL DEFAULT '{}',
  ADD COLUMN preferred_relationship_goals text[] NOT NULL DEFAULT '{}',
  ADD COLUMN hard_age boolean NOT NULL DEFAULT true,
  ADD COLUMN hard_region boolean NOT NULL DEFAULT false,
  ADD COLUMN hard_goal boolean NOT NULL DEFAULT false,
  ADD COLUMN use_shared_interests boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT user_preferences_hard_region_needs_values
    CHECK (NOT hard_region OR cardinality(preferred_regions) > 0),
  ADD CONSTRAINT user_preferences_hard_goal_needs_values
    CHECK (NOT hard_goal OR cardinality(preferred_relationship_goals) > 0);

ALTER TABLE posts
  ADD COLUMN title text CHECK (btrim(title) <> ''),
  ADD COLUMN post_type text CHECK (post_type IN ('single', 'dating', 'relationship')),
  ADD COLUMN relationship_id uuid REFERENCES relationships(id) ON DELETE RESTRICT,
  ADD COLUMN published_at timestamptz,
  ADD COLUMN content_revision bigint NOT NULL DEFAULT 1 CHECK (content_revision > 0),
  ADD CONSTRAINT posts_relationship_story_requires_pair
    CHECK (post_type <> 'relationship' OR relationship_id IS NOT NULL),
  ADD CONSTRAINT posts_single_story_has_no_pair
    CHECK (post_type <> 'single' OR relationship_id IS NULL);

CREATE INDEX posts_discovery_publication_idx
  ON posts (published_at DESC, id) WHERE published_at IS NOT NULL;
CREATE INDEX posts_relationship_idx
  ON posts (relationship_id) WHERE relationship_id IS NOT NULL;

CREATE TABLE user_traits (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trait_key text NOT NULL CHECK (btrim(trait_key) <> ''),
  score numeric(5,2) NOT NULL CHECK (score BETWEEN 0 AND 100),
  source text NOT NULL DEFAULT 'manual' CHECK (btrim(source) <> ''),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, trait_key)
);

CREATE TABLE preference_items (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature_key text NOT NULL CHECK (btrim(feature_key) <> ''),
  desired_value numeric(5,2) NOT NULL CHECK (desired_value BETWEEN 0 AND 100),
  importance_weight numeric(5,2) NOT NULL DEFAULT 1
    CHECK (importance_weight BETWEEN 0.01 AND 999.99),
  is_required boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, feature_key)
);

CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE INDEX blocks_blocked_lookup_idx ON blocks (blocked_id, blocker_id);

CREATE TABLE interaction_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'impression', 'profile_opened', 'profile_saved', 'profile_dismissed',
    'not_my_type', 'connection_requested', 'connection_accepted'
  )),
  event_context text NOT NULL DEFAULT 'romantic' CHECK (event_context = 'romantic'),
  idempotency_key text NOT NULL CHECK (btrim(idempotency_key) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (viewer_id, idempotency_key),
  CHECK (viewer_id <> target_user_id)
);

CREATE INDEX interaction_events_viewer_time_idx ON interaction_events (viewer_id, created_at DESC);
CREATE INDEX interaction_events_target_idx ON interaction_events (target_user_id);

CREATE TABLE learned_preference_features (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_context text NOT NULL DEFAULT 'romantic' CHECK (model_context = 'romantic'),
  feature_key text NOT NULL CHECK (btrim(feature_key) <> ''),
  long_term_value numeric(7,3) NOT NULL DEFAULT 0 CHECK (long_term_value BETWEEN -1 AND 1),
  short_term_value numeric(7,3) NOT NULL DEFAULT 0 CHECK (short_term_value BETWEEN -1 AND 1),
  evidence_count integer NOT NULL DEFAULT 0 CHECK (evidence_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, model_context, feature_key)
);

CREATE TABLE ranking_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('compatibility', 'for-you')),
  algorithm_version text NOT NULL CHECK (btrim(algorithm_version) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  item_ids uuid[] NOT NULL CHECK (array_position(item_ids, NULL) IS NULL),
  scores jsonb NOT NULL,
  CHECK (CASE WHEN jsonb_typeof(scores) = 'array'
    THEN jsonb_array_length(scores) = cardinality(item_ids) ELSE false END)
);

CREATE INDEX ranking_snapshots_viewer_idx ON ranking_snapshots (viewer_id, created_at DESC);
CREATE INDEX ranking_snapshots_expiry_idx ON ranking_snapshots (expires_at);

CREATE TABLE post_topics (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  topic_key text NOT NULL CHECK (topic_key ~ '^[a-z][a-z0-9_]{0,47}$'),
  PRIMARY KEY (post_id, topic_key)
);

CREATE INDEX post_topics_topic_lookup_idx ON post_topics (topic_key, post_id);

CREATE TABLE post_participant_approvals (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_revision bigint NOT NULL CHECK (post_revision > 0),
  approval_status text NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'declined')),
  approved_at timestamptz,
  allow_pair_ranking boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id, post_revision),
  CHECK ((approval_status = 'approved') = (approved_at IS NOT NULL)),
  CHECK (NOT allow_pair_ranking OR approval_status = 'approved')
);

CREATE INDEX post_participant_approvals_user_idx ON post_participant_approvals (user_id);

CREATE TABLE discovery_settings (
  viewer_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  reset_through bigint NOT NULL DEFAULT 0 CHECK (reset_through >= 0),
  muted_post_types text[] NOT NULL DEFAULT '{}'
    CHECK (muted_post_types <@ ARRAY['single', 'dating', 'relationship']::text[]),
  muted_tags text[] NOT NULL DEFAULT '{}' CHECK (array_position(muted_tags, NULL) IS NULL)
);

CREATE TABLE discovery_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,
  topic text CHECK (topic ~ '^[a-z][a-z0-9_]{0,47}$'),
  event_type text NOT NULL CHECK (event_type IN (
    'IMPRESSION', 'OPEN', 'LIKE', 'UNLIKE', 'SAVE', 'UNSAVE', 'MORE_LIKE_THIS',
    'NOT_INTERESTED', 'HIDE', 'FOLLOW_TOPIC', 'UNFOLLOW_TOPIC', 'LESS_TOPIC', 'CLEAR_LESS_TOPIC'
  )),
  request_id uuid,
  position integer,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (viewer_id, event_id),
  CHECK ((post_id IS NULL) <> (topic IS NULL)),
  CHECK ((event_type IN ('FOLLOW_TOPIC', 'UNFOLLOW_TOPIC', 'LESS_TOPIC', 'CLEAR_LESS_TOPIC'))
    = (topic IS NOT NULL)),
  CHECK (CASE WHEN event_type = 'IMPRESSION'
    THEN request_id IS NOT NULL AND position IS NOT NULL AND position > 0
    ELSE request_id IS NULL AND position IS NULL END)
);

CREATE INDEX discovery_events_viewer_seq_idx ON discovery_events (viewer_id, seq);
CREATE INDEX discovery_events_post_idx ON discovery_events (post_id) WHERE post_id IS NOT NULL;
CREATE UNIQUE INDEX discovery_impression_once_idx
  ON discovery_events (viewer_id, request_id, post_id) WHERE event_type = 'IMPRESSION';

CREATE TABLE discovery_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array')
);

CREATE INDEX discovery_snapshots_expiry_idx ON discovery_snapshots (expires_at);
CREATE INDEX discovery_snapshots_viewer_idx ON discovery_snapshots (viewer_id);

CREATE TABLE discovery_deliveries (
  snapshot_id uuid NOT NULL REFERENCES discovery_snapshots(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  PRIMARY KEY (snapshot_id, position),
  UNIQUE (snapshot_id, post_id)
);

CREATE INDEX discovery_deliveries_post_idx ON discovery_deliveries (post_id);

COMMIT;
