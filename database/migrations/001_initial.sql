CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE,
  password_hash text, account_status text NOT NULL DEFAULT 'active' CHECK (account_status IN ('active','paused','closed')),
  is_synthetic boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (is_synthetic OR password_hash IS NOT NULL)
);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name text NOT NULL, birth_date date NOT NULL, gender_identity text NOT NULL,
  seeking_genders text[] NOT NULL DEFAULT ARRAY['any']::text[], region_code text NOT NULL,
  bio text NOT NULL DEFAULT '', relationship_goal text NOT NULL,
  dating_status text NOT NULL DEFAULT 'single' CHECK (dating_status IN ('single','focused','relationship','unavailable')),
  is_discoverable boolean NOT NULL DEFAULT true, allow_behavioural_personalization boolean NOT NULL DEFAULT true,
  onboarding_completed_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE partner_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_age_min int NOT NULL DEFAULT 18 CHECK (preferred_age_min >= 18),
  preferred_age_max int NOT NULL DEFAULT 80 CHECK (preferred_age_max >= preferred_age_min),
  preferred_regions text[] NOT NULL DEFAULT '{}', preferred_relationship_goals text[] NOT NULL DEFAULT '{}',
  hard_age boolean NOT NULL DEFAULT true, hard_region boolean NOT NULL DEFAULT false,
  hard_goal boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE user_traits (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trait_key text NOT NULL, score numeric(5,2) NOT NULL CHECK (score BETWEEN 0 AND 100),
  source text NOT NULL DEFAULT 'synthetic', updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,trait_key)
);
CREATE TABLE preference_items (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature_key text NOT NULL, desired_value numeric(5,2) NOT NULL CHECK (desired_value BETWEEN 0 AND 100),
  importance_weight numeric(5,2) NOT NULL DEFAULT 1 CHECK (importance_weight > 0),
  is_required boolean NOT NULL DEFAULT false, PRIMARY KEY(user_id,feature_key)
);
CREATE TABLE interests (id serial PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE user_interests (user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, interest_id int NOT NULL REFERENCES interests(id), PRIMARY KEY(user_id,interest_id));
CREATE TABLE user_text_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text_category text NOT NULL, text_role text NOT NULL CHECK (text_role IN ('self','desired')),
  content text NOT NULL, visibility text NOT NULL DEFAULT 'private', UNIQUE(user_id,text_category,text_role)
);
CREATE TABLE user_embeddings (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, text_category text NOT NULL,
  text_role text NOT NULL CHECK (text_role IN ('self','desired')),
  embedding_model text NOT NULL, embedding_version text NOT NULL,
  embedding vector(384) NOT NULL, source_text_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,text_category,text_role,embedding_model,embedding_version)
);
CREATE TABLE blocks (blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(blocker_id,blocked_id), CHECK(blocker_id <> blocked_id));
CREATE TABLE connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_low_id uuid NOT NULL REFERENCES users(id), user_high_id uuid NOT NULL REFERENCES users(id),
  initiated_by_user_id uuid NOT NULL REFERENCES users(id), status text NOT NULL CHECK(status IN ('requested','mutual','declined','closed')),
  requested_at timestamptz NOT NULL DEFAULT now(), responded_at timestamptz, closed_at timestamptz,
  UNIQUE(user_low_id,user_high_id), CHECK(user_low_id < user_high_id), CHECK(initiated_by_user_id IN (user_low_id,user_high_id))
);
CREATE TABLE relationship_pairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_low_id uuid NOT NULL REFERENCES users(id), user_high_id uuid NOT NULL REFERENCES users(id),
  relationship_status text NOT NULL DEFAULT 'pending' CHECK(relationship_status IN ('pending','confirmed','ended')),
  requested_at timestamptz NOT NULL DEFAULT now(), confirmed_at timestamptz, ended_at timestamptz,
  CHECK(user_low_id < user_high_id)
);
CREATE TABLE relationship_confirmations (
  pair_id uuid NOT NULL REFERENCES relationship_pairs(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users(id),
  confirmation_status text NOT NULL CHECK(confirmation_status IN ('pending','approved','declined')),
  confirmed_at timestamptz, PRIMARY KEY(pair_id,user_id)
);
CREATE TABLE posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author_id uuid NOT NULL REFERENCES users(id), relationship_pair_id uuid REFERENCES relationship_pairs(id),
  post_type text NOT NULL CHECK(post_type IN ('single','dating','relationship')),
  title text NOT NULL, body text NOT NULL, visibility text NOT NULL DEFAULT 'public',
  publication_status text NOT NULL DEFAULT 'draft' CHECK(publication_status IN ('draft','published')),
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE TABLE post_topics (post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE, topic_key text NOT NULL, PRIMARY KEY(post_id,topic_key));
CREATE TABLE post_participant_approvals (post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users(id), approval_status text NOT NULL CHECK(approval_status IN ('pending','approved','declined')), PRIMARY KEY(post_id,user_id));
CREATE TABLE interaction_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), viewer_id uuid NOT NULL REFERENCES users(id),
  target_user_id uuid REFERENCES users(id), target_post_id uuid REFERENCES posts(id),
  event_type text NOT NULL, event_context text NOT NULL CHECK(event_context IN ('romantic','content')),
  idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(viewer_id,idempotency_key), CHECK((target_user_id IS NOT NULL)::int + (target_post_id IS NOT NULL)::int = 1)
);
CREATE TABLE learned_preference_features (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, model_context text NOT NULL CHECK(model_context IN ('romantic','content')),
  feature_key text NOT NULL, long_term_value numeric(7,3) NOT NULL DEFAULT 0,
  short_term_value numeric(7,3) NOT NULL DEFAULT 0, evidence_count int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,model_context,feature_key)
);
CREATE TABLE ranking_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode text NOT NULL, algorithm_version text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  item_ids uuid[] NOT NULL, scores jsonb NOT NULL
);
CREATE INDEX profiles_discovery_idx ON profiles(is_discoverable,dating_status,region_code);
CREATE INDEX events_viewer_time_idx ON interaction_events(viewer_id,created_at DESC);
CREATE INDEX snapshots_viewer_idx ON ranking_snapshots(viewer_id,created_at DESC);


