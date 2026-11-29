BEGIN;

-- Only the trusted app's direct database connection can opt out for a transaction.
CREATE OR REPLACE FUNCTION public.face_verification_required()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT NOT (
    current_setting('luvora.require_face_verification', true) IS NOT DISTINCT FROM 'off'
    AND session_user <> 'authenticator'
    AND pg_has_role(session_user, 'service_role', 'MEMBER')
  );
$$;

REVOKE ALL ON FUNCTION public.face_verification_required() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.face_verification_required() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.profile_is_matchable(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p JOIN public.users u ON u.id = p.user_id
    WHERE p.user_id = p_user_id AND u.account_status = 'active' AND p.is_discoverable
      AND p.onboarding_completed_at IS NOT NULL
      AND p.date_of_birth <= (current_date - interval '18 years')::date
      AND (NOT public.face_verification_required()
        OR (SELECT fv.status FROM public.face_verifications fv
            WHERE fv.user_id = p.user_id ORDER BY fv.submitted_at DESC,fv.id DESC LIMIT 1) = 'approved')
  ) AND NOT public.has_active_connection(p_user_id);
$$;

COMMIT;
