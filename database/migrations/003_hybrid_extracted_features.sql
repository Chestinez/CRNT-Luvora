CREATE TABLE extracted_profile_features (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_text_id uuid NOT NULL REFERENCES user_text_profiles(id) ON DELETE CASCADE,
  subject_role text NOT NULL CHECK (subject_role IN ('self', 'desired')),
  feature_key text NOT NULL,
  proposed_value text NOT NULL CHECK (proposed_value IN ('yes', 'no', 'conditional')),
  proposed_hard boolean NOT NULL DEFAULT false,
  evidence_text text NOT NULL,
  review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'accepted', 'corrected', 'rejected')),
  corrected_value text CHECK (corrected_value IN ('yes', 'no', 'conditional')),
  CHECK ((review_status = 'corrected') = (corrected_value IS NOT NULL)),
  extraction_model text NOT NULL,
  extraction_version text NOT NULL,
  source_text_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_text_id, feature_key, extraction_model, extraction_version, source_text_hash)
);
CREATE INDEX extracted_profile_features_pending ON extracted_profile_features (source_text_id)
  WHERE review_status = 'pending';
