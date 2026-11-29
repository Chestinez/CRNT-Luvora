-- Populate the current development schema before applying the Discovery upgrade.
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('5343221b-4f42-4358-9e59-e1f172941300', 'upgrade-viewer@example.test', '{}'),
  ('5343221b-4f42-4358-9e59-e1f172941301', 'upgrade-member@example.test', '{}');

UPDATE public.profiles SET display_name = 'Existing Member', bio = 'Existing profile details',
  date_of_birth = '1998-01-01', gender = 'woman', is_discoverable = true
WHERE user_id IN ('5343221b-4f42-4358-9e59-e1f172941300', '5343221b-4f42-4358-9e59-e1f172941301');

INSERT INTO public.profile_photos (user_id, storage_path, is_primary) VALUES
  ('5343221b-4f42-4358-9e59-e1f172941301', '5343221b-4f42-4358-9e59-e1f172941301/existing.webp', true);
INSERT INTO public.compatibility_assessments (user_id, answers, core_completed_at) VALUES
  ('5343221b-4f42-4358-9e59-e1f172941301', '{"goals-01":["serious"]}', now());
INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action) VALUES
  ('5343221b-4f42-4358-9e59-e1f172941300', '5343221b-4f42-4358-9e59-e1f172941301', 'saved');
UPDATE public.user_preferences SET preferred_genders = ARRAY['woman'], min_age = 23
WHERE user_id = '5343221b-4f42-4358-9e59-e1f172941300';

COMMIT;
