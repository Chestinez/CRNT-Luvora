BEGIN;

CREATE TABLE IF NOT EXISTS public.profile_interest_feedback (
  viewer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  interest_id uuid NOT NULL REFERENCES public.interests(id) ON DELETE CASCADE,
  PRIMARY KEY (viewer_id, interest_id)
);

ALTER TABLE public.profile_interest_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_interest_feedback FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.profile_interest_feedback_state()
RETURNS TABLE (enabled boolean, interests text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.allow_behavioural_personalization,
    ARRAY(SELECT i.slug FROM public.profile_interest_feedback f
      JOIN public.interests i ON i.id = f.interest_id
      WHERE f.viewer_id = p.user_id AND p.allow_behavioural_personalization ORDER BY i.slug)
  FROM public.profiles p WHERE p.user_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.set_profile_interest_feedback(p_target uuid, p_slug text, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_viewer uuid := auth.uid();
  v_consent boolean;
  v_interest uuid;
BEGIN
  SELECT allow_behavioural_personalization INTO v_consent
    FROM public.profiles WHERE user_id = v_viewer FOR SHARE;
  IF v_consent IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Turn on Personalize For You in Settings to use interest feedback.' USING ERRCODE = 'LV403';
  END IF;

  SELECT id INTO v_interest FROM public.interests WHERE slug = p_slug;
  IF NOT p_enabled THEN
    DELETE FROM public.profile_interest_feedback WHERE viewer_id = v_viewer AND interest_id = v_interest;
    RETURN;
  END IF;

  IF public.can_match_users(v_viewer, p_target) IS DISTINCT FROM true
    OR EXISTS (SELECT FROM public.profile_browse_actions h WHERE h.action = 'hidden'
      AND (h.viewer_id, h.target_user_id) IN ((v_viewer, p_target), (p_target, v_viewer)))
    OR NOT EXISTS (SELECT FROM public.user_interests WHERE user_id = p_target AND interest_id = v_interest)
  THEN
    RAISE EXCEPTION 'This interest is no longer available on that profile.' USING ERRCODE = 'LV404';
  END IF;

  INSERT INTO public.profile_interest_feedback (viewer_id, interest_id) VALUES (v_viewer, v_interest)
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_profile_learning(p_viewer uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(612834, 1);
  DELETE FROM public.profile_learning_evidence WHERE viewer_id = p_viewer;
  DELETE FROM public.profile_interest_feedback WHERE viewer_id = p_viewer;
  DELETE FROM public.ranking_snapshots
  WHERE mode = 'for-you' AND (viewer_id = p_viewer OR item_ids @> ARRAY[p_viewer]);
END;
$$;

REVOKE ALL ON FUNCTION public.profile_interest_feedback_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.profile_interest_feedback_state() TO service_role;
REVOKE ALL ON FUNCTION public.set_profile_interest_feedback(uuid, text, boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_profile_interest_feedback(uuid, text, boolean) TO authenticated;

COMMIT;
