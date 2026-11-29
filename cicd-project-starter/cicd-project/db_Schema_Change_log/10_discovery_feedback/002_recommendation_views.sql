BEGIN;

CREATE TABLE IF NOT EXISTS public.profile_recommendation_views (
  viewer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  viewed_on date NOT NULL,
  viewed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  position integer NOT NULL CHECK (position BETWEEN 1 AND 30),
  ranking_version text NOT NULL,
  request_id uuid UNIQUE REFERENCES public.match_requests(id) ON DELETE SET NULL,
  PRIMARY KEY (viewer_id, target_id, viewed_on),
  CHECK (viewer_id <> target_id)
);

ALTER TABLE public.profile_recommendation_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_recommendation_views FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.issue_profile_recommendation_deck(p_items uuid[], p_varied boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_viewer uuid := auth.uid();
  v_enabled boolean;
  v_deck uuid;
BEGIN
  SELECT allow_behavioural_personalization INTO v_enabled
  FROM public.profiles WHERE user_id = v_viewer FOR SHARE;
  IF v_enabled IS DISTINCT FROM true OR coalesce(cardinality(p_items), 0) NOT BETWEEN 1 AND 30 THEN
    RETURN NULL;
  END IF;

  DELETE FROM public.ranking_snapshots WHERE viewer_id = v_viewer
    AND algorithm_version IN ('questionnaire-v2', 'questionnaire-v2-varied')
    AND expires_at <= now();
  DELETE FROM public.profile_recommendation_views
  WHERE viewer_id = v_viewer AND viewed_on < (statement_timestamp() AT TIME ZONE 'UTC')::date - 30;

  INSERT INTO public.ranking_snapshots (viewer_id, mode, algorithm_version, expires_at, item_ids, scores)
  SELECT v_viewer, 'for-you', CASE WHEN p_varied THEN 'questionnaire-v2-varied' ELSE 'questionnaire-v2' END,
    now() + interval '1 hour', p_items, jsonb_agg(NULL::integer)
  FROM unnest(p_items)
  RETURNING id INTO v_deck;
  RETURN v_deck;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_profile_recommendation_view(p_deck uuid, p_target uuid)
RETURNS date LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_viewer uuid := auth.uid();
  v_enabled boolean;
  v_day date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
  v_position integer;
  v_version text;
BEGIN
  SELECT allow_behavioural_personalization INTO v_enabled
    FROM public.profiles WHERE user_id = v_viewer FOR SHARE;
  IF v_enabled IS DISTINCT FROM true OR public.can_match_users(v_viewer, p_target) IS DISTINCT FROM true
    OR EXISTS (SELECT FROM public.profile_browse_actions h WHERE h.action = 'hidden'
      AND (h.viewer_id, h.target_user_id) IN ((v_viewer, p_target), (p_target, v_viewer)))
  THEN
    RETURN NULL;
  END IF;

  SELECT array_position(s.item_ids, p_target), s.algorithm_version INTO v_position, v_version
  FROM public.ranking_snapshots s
  WHERE s.id = p_deck AND s.viewer_id = v_viewer AND p_target = ANY(s.item_ids)
    AND s.algorithm_version IN ('questionnaire-v2', 'questionnaire-v2-varied')
    AND s.expires_at > statement_timestamp();
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.profile_recommendation_views (viewer_id, target_id, viewed_on, position, ranking_version)
  VALUES (v_viewer, p_target, v_day, v_position, v_version)
  ON CONFLICT (viewer_id, target_id, viewed_on) DO NOTHING;
  RETURN v_day;
END;
$$;

CREATE OR REPLACE FUNCTION public.send_recommended_match_request(p_target uuid, p_deck uuid)
RETURNS public.match_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_viewer uuid := auth.uid();
  v_day date;
  v_request public.match_requests;
BEGIN
  v_request := public.send_match_request(p_target);
  -- An explicit Connect click also confirms exposure, including a quick click before the timer.
  IF v_request.sender_id = v_viewer AND v_request.created_at = transaction_timestamp() THEN
    v_day := public.record_profile_recommendation_view(p_deck, p_target);
    UPDATE public.profile_recommendation_views SET request_id = v_request.id
    WHERE viewer_id = v_viewer AND target_id = p_target AND viewed_on = v_day AND request_id IS NULL;
  END IF;
  RETURN v_request;
END;
$$;

-- Internal evaluation joins the original invitation, so accepting updates one outcome.
CREATE OR REPLACE VIEW public.profile_recommendation_outcomes AS
SELECT v.viewer_id, v.target_id, v.viewed_at, v.position, v.ranking_version, v.request_id,
  CASE WHEN r.status = 'accepted' THEN r.responded_at END AS accepted_at
FROM public.profile_recommendation_views v LEFT JOIN public.match_requests r ON r.id = v.request_id;
REVOKE ALL ON public.profile_recommendation_outcomes FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.clear_profile_learning(p_viewer uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(612834, 1);
  DELETE FROM public.profile_learning_evidence WHERE viewer_id = p_viewer;
  DELETE FROM public.profile_interest_feedback WHERE viewer_id = p_viewer;
  DELETE FROM public.profile_recommendation_views WHERE viewer_id = p_viewer;
  DELETE FROM public.ranking_snapshots
  WHERE mode = 'for-you' AND (viewer_id = p_viewer OR item_ids @> ARRAY[p_viewer]);
END;
$$;

REVOKE ALL ON FUNCTION public.issue_profile_recommendation_deck(uuid[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_profile_recommendation_deck(uuid[], boolean) TO service_role;
REVOKE ALL ON FUNCTION public.record_profile_recommendation_view(uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.record_profile_recommendation_view(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.send_recommended_match_request(uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.send_recommended_match_request(uuid, uuid) TO authenticated;

COMMIT;
