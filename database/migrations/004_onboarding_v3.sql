ALTER TABLE user_text_profiles ADD COLUMN onboarding_revision uuid;
ALTER TABLE extracted_profile_features ADD COLUMN onboarding_revision uuid;
ALTER TABLE extracted_profile_features ADD COLUMN preference_strength text NOT NULL DEFAULT 'ordinary'
  CHECK (preference_strength IN ('ordinary', 'strong', 'required'));
ALTER TABLE extracted_profile_features ADD COLUMN condition_text text;
ALTER TABLE extracted_profile_features ADD COLUMN review_reason text CHECK (review_reason IN ('rejected','misunderstood'));

CREATE TABLE onboarding_analysis_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_text_id uuid NOT NULL REFERENCES user_text_profiles(id) ON DELETE CASCADE,
  source_revision uuid NOT NULL,
  worker_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','ready','failed','stale')),
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX onboarding_one_active_job ON onboarding_analysis_jobs(source_text_id,source_revision)
  WHERE status IN ('queued','running');

CREATE TABLE onboarding_confirmed_features (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature_key text NOT NULL,
  category text NOT NULL,
  role text NOT NULL CHECK (role IN ('self','desired')),
  value text NOT NULL CHECK (value IN ('yes','no','conditional')),
  strength text NOT NULL CHECK (strength IN ('ordinary','strong','required')),
  condition_text text,
  source_kind text NOT NULL CHECK (source_kind IN ('manual','review')),
  source_text_id uuid REFERENCES user_text_profiles(id) ON DELETE SET NULL,
  source_revision uuid,
  source_text_hash text,
  needs_review boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,feature_key,role)
);
