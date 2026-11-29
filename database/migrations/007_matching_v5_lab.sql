CREATE TABLE IF NOT EXISTS matching_v5_lab_sessions (
  id uuid PRIMARY KEY,
  revision integer NOT NULL DEFAULT 0,
  state jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '4 hours'
);
CREATE INDEX IF NOT EXISTS matching_v5_lab_expiry_idx ON matching_v5_lab_sessions (expires_at);

