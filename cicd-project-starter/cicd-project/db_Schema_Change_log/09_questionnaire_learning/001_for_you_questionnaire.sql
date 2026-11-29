BEGIN;

-- Expose only the inputs needed to adjust a directional questionnaire score.
CREATE OR REPLACE FUNCTION public.questionnaire_learning_signals(p_candidates uuid[])
RETURNS TABLE (candidate_id uuid, forward boolean, affinity double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH viewer AS MATERIALIZED (
    SELECT v.user_id, v.interests
    FROM public.discoverable_profiles v
    JOIN public.profiles p ON p.user_id = v.user_id
    WHERE v.user_id = auth.uid() AND p.allow_behavioural_personalization
  ), eligible AS MATERIALIZED (
    SELECT v.user_id AS viewer_id, v.interests AS viewer_interests, c.user_id, c.interests
    FROM viewer v
    JOIN public.discoverable_profiles c ON c.user_id = ANY(p_candidates)
    WHERE public.can_match_users(v.user_id, c.user_id)
      AND NOT EXISTS (
        SELECT FROM public.profile_browse_actions h WHERE h.action = 'hidden'
        AND (h.viewer_id, h.target_user_id) IN ((v.user_id, c.user_id), (c.user_id, v.user_id))
      )
  ), actors AS MATERIALIZED (
    SELECT user_id FROM viewer
    UNION ALL
    SELECT user_id FROM eligible
  ), models AS MATERIALIZED (
    SELECT * FROM public.profile_learning_models(ARRAY(SELECT user_id FROM actors))
    WHERE confidence > 0
  ), traits AS MATERIALIZED (
    SELECT t.user_id, jsonb_object_agg(t.trait_key, t.score) AS values
    FROM public.user_traits t JOIN actors a ON a.user_id = t.user_id GROUP BY t.user_id
  )
  SELECT e.user_id, d.forward, sum(w.share * m.confidence * overlap.fit)
  FROM eligible e
  CROSS JOIN LATERAL (VALUES
    (true, e.viewer_id, e.user_id, e.interests),
    (false, e.user_id, e.viewer_id, e.viewer_interests)
  ) AS d(forward, actor, target_id, interests)
  JOIN models m ON m.actor = d.actor
  JOIN (VALUES (30, 0.65), (120, 0.35)) AS w(days, share) ON w.days = m.window_days
  LEFT JOIN traits t ON t.user_id = d.target_id
  CROSS JOIN LATERAL (
    SELECT public.profile_learning_fit(t.values, d.interests, m.traits, m.interests) AS fit
  ) AS overlap
  -- A fresh or reset viewer follows the stated baseline even if a candidate has feedback.
  WHERE overlap.fit IS NOT NULL
    AND EXISTS (SELECT FROM models WHERE actor = auth.uid())
  GROUP BY e.user_id, d.forward;
$$;

REVOKE ALL ON FUNCTION public.questionnaire_learning_signals(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.questionnaire_learning_signals(uuid[]) TO service_role;

COMMIT;
