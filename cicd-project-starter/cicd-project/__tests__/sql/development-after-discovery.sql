BEGIN;
SET LOCAL plpgsql.check_asserts = on;

DO $$
DECLARE
  viewer uuid := '5343221b-4f42-4358-9e59-e1f172941300';
  member uuid := '5343221b-4f42-4358-9e59-e1f172941301';
BEGIN
  ASSERT EXISTS (SELECT FROM auth.users WHERE id = member AND email = 'upgrade-member@example.test');
  ASSERT EXISTS (SELECT FROM public.profiles WHERE user_id = member AND is_discoverable
    AND display_name = 'Existing Member' AND bio = 'Existing profile details'
    AND onboarding_completed_at IS NOT NULL AND NOT allow_behavioural_personalization);
  ASSERT EXISTS (SELECT FROM public.profile_photos WHERE user_id = member
    AND storage_path = member::text || '/existing.webp' AND is_primary);
  ASSERT EXISTS (SELECT FROM public.compatibility_assessments WHERE user_id = member
    AND answers = '{"goals-01":["serious"]}' AND core_completed_at IS NOT NULL);
  ASSERT EXISTS (SELECT FROM public.profile_browse_actions
    WHERE viewer_id = viewer AND target_user_id = member AND action = 'saved');
  ASSERT EXISTS (SELECT FROM public.user_preferences WHERE user_id = viewer
    AND preferred_genders = ARRAY['woman'] AND min_age = 23);
  ASSERT NOT EXISTS (SELECT FROM public.profile_learning_evidence WHERE viewer_id = viewer);
  ASSERT public.face_verification_required();
  DELETE FROM auth.users WHERE id IN (viewer, member);
END;
$$;

COMMIT;
