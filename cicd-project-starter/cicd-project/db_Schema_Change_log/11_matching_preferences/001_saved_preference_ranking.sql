BEGIN;

-- Reuse the structured profile scorer. The questionnaire list handles shared interests as a
-- separate tie-break, so its preference fit excludes that component.
CREATE OR REPLACE FUNCTION public.directional_preference_fit(
  p_seeker public.discoverable_profiles,
  p_candidate public.discoverable_profiles,
  p_include_interests boolean
)
RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT avg(category.fit)
  FROM (SELECT 1) AS input
  LEFT JOIN public.user_preferences pref ON pref.user_id = p_seeker.user_id
  CROSS JOIN LATERAL (VALUES
    (CASE WHEN NOT pref.hard_age AND p_candidate.age_years IS NOT NULL THEN
      greatest(0, 1 - greatest(pref.min_age - p_candidate.age_years,
        p_candidate.age_years - pref.max_age, 0) / 10.0) END),
    (CASE WHEN NOT pref.hard_region AND cardinality(pref.preferred_regions) > 0
        AND p_candidate.region_code IS NOT NULL THEN
      EXISTS (SELECT FROM unnest(pref.preferred_regions) AS wanted(value)
        WHERE lower(btrim(wanted.value)) = lower(btrim(p_candidate.region_code)))::integer END),
    (CASE WHEN NOT pref.hard_goal AND cardinality(pref.preferred_relationship_goals) > 0
        AND p_candidate.relationship_goal IS NOT NULL THEN
      EXISTS (SELECT FROM unnest(pref.preferred_relationship_goals) AS wanted(value)
        WHERE lower(btrim(wanted.value)) = lower(btrim(p_candidate.relationship_goal)))::integer END),
    (CASE WHEN p_include_interests AND coalesce(pref.use_shared_interests, true)
        AND cardinality(p_seeker.interests) > 0 AND cardinality(p_candidate.interests) > 0 THEN
      (SELECT count(*)::numeric FROM (
        SELECT unnest(p_seeker.interests) INTERSECT SELECT unnest(p_candidate.interests)
      ) AS shared) /
      (SELECT count(*) FROM (
        SELECT unnest(p_seeker.interests) UNION SELECT unnest(p_candidate.interests)
      ) AS combined) END),
    ((SELECT sum(item.importance_weight * (1 - abs(item.desired_value - trait.score) / 100))
             / sum(item.importance_weight)
      FROM public.preference_items item
      JOIN public.user_traits trait
        ON trait.user_id = p_candidate.user_id AND trait.trait_key = item.feature_key
      WHERE item.user_id = p_seeker.user_id AND NOT item.is_required))
  ) AS category(fit);
$$;

REVOKE ALL ON FUNCTION public.directional_preference_fit(
  public.discoverable_profiles, public.discoverable_profiles, boolean
) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.directional_preference_fit(
  p_seeker public.discoverable_profiles, p_candidate public.discoverable_profiles
)
RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT public.directional_preference_fit(p_seeker, p_candidate, true);
$$;

CREATE OR REPLACE FUNCTION public.compatibility_candidate_snapshots()
RETURNS TABLE (viewer jsonb, candidate jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT
    jsonb_build_object('profile', to_jsonb(me), 'preferences', to_jsonb(mp),
      'assessment', to_jsonb(ma), 'stated_fit', public.directional_preference_fit(me, other, false)),
    jsonb_build_object('profile', to_jsonb(other), 'preferences', to_jsonb(op),
      'assessment', to_jsonb(oa), 'stated_fit', public.directional_preference_fit(other, me, false),
      'is_saved', EXISTS (SELECT 1 FROM public.profile_browse_actions saved
        WHERE saved.viewer_id = me.user_id AND saved.target_user_id = other.user_id AND saved.action = 'saved'))
  FROM public.discoverable_profiles me
  JOIN public.compatibility_assessments ma ON ma.user_id = me.user_id AND ma.core_completed_at IS NOT NULL
  LEFT JOIN public.user_preferences mp ON mp.user_id = me.user_id
  JOIN public.discoverable_profiles other ON other.user_id <> me.user_id
  JOIN public.compatibility_assessments oa ON oa.user_id = other.user_id AND oa.core_completed_at IS NOT NULL
  LEFT JOIN public.user_preferences op ON op.user_id = other.user_id
  WHERE me.user_id = auth.uid()
    AND public.profile_browsing_state() = 'available'
    AND public.can_match_users(me.user_id, other.user_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.profile_browse_actions hidden
      WHERE hidden.action = 'hidden'
        AND ((hidden.viewer_id = me.user_id AND hidden.target_user_id = other.user_id)
          OR (hidden.viewer_id = other.user_id AND hidden.target_user_id = me.user_id))
    )
  ORDER BY other.user_id
  LIMIT 500;
$$;

REVOKE ALL ON FUNCTION public.compatibility_candidate_snapshots() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compatibility_candidate_snapshots() TO service_role;

COMMIT;
