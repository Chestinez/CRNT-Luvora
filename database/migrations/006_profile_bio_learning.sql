ALTER TABLE interaction_events
  ADD COLUMN IF NOT EXISTS target_bio_hash text;

CREATE INDEX IF NOT EXISTS romantic_bio_history_idx
  ON interaction_events (viewer_id, created_at DESC, target_user_id)
  WHERE event_context = 'romantic' AND target_bio_hash IS NOT NULL
    AND event_type IN ('profile_saved', 'connection_requested');

