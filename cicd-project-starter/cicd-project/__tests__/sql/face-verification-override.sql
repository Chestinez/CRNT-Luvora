BEGIN;
SET LOCAL plpgsql.check_asserts = on;

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('95f00000-0000-4000-8000-000000000001', 'verification-test-viewer@example.test', '{}'),
       ('95f00000-0000-4000-8000-000000000002', 'verification-test-candidate@example.test', '{}');

UPDATE public.profiles SET date_of_birth = (current_date - interval '26 years')::date,
  onboarding_completed_at = now(), is_discoverable = true
WHERE user_id IN ('95f00000-0000-4000-8000-000000000001', '95f00000-0000-4000-8000-000000000002');

SELECT set_config('request.jwt.claim.sub', '95f00000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
SAVEPOINT before_override;

DO $$
DECLARE
  candidate uuid := '95f00000-0000-4000-8000-000000000002';
BEGIN
  ASSERT public.face_verification_required();
  ASSERT NOT public.can_view_profile(candidate);
  ASSERT NOT public.can_match_users(auth.uid(), candidate);

  PERFORM set_config('luvora.require_face_verification', 'off', true);
  ASSERT NOT public.face_verification_required();
  ASSERT public.can_view_profile(candidate);
  ASSERT public.can_match_users(auth.uid(), candidate);
END;
$$;

RESET ROLE;
UPDATE public.profiles SET is_discoverable = false
WHERE user_id = '95f00000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;

DO $$ BEGIN
  ASSERT NOT public.can_view_profile('95f00000-0000-4000-8000-000000000002'),
    'The override must preserve profile visibility';
END; $$;

ROLLBACK TO SAVEPOINT before_override;
SET LOCAL SESSION AUTHORIZATION authenticated;

DO $$ BEGIN
  ASSERT public.face_verification_required(), 'The database flag must clear when rolled back';
  PERFORM set_config('luvora.require_face_verification', 'off', true);
  ASSERT public.face_verification_required(), 'An untrusted login cannot opt out';
  ASSERT NOT public.can_view_profile('95f00000-0000-4000-8000-000000000002');
END; $$;

RESET SESSION AUTHORIZATION;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticator') THEN
    CREATE ROLE authenticator NOLOGIN;
  END IF;
END; $$;
GRANT authenticated, service_role TO authenticator;
SET LOCAL SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;

DO $$ BEGIN
  PERFORM set_config('luvora.require_face_verification', 'off', true);
  ASSERT public.face_verification_required(), 'A PostgREST session cannot opt out';
END; $$;

ROLLBACK;
