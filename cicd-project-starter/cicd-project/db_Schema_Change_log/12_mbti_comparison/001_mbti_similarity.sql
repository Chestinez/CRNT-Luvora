BEGIN;

ALTER TABLE public.personality_assessments
  ADD COLUMN IF NOT EXISTS allow_mbti_comparison boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.clear_unpublished_mbti_comparison()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.allow_mbti_comparison := false;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clear_unpublished_mbti_comparison ON public.personality_assessments;
CREATE TRIGGER clear_unpublished_mbti_comparison BEFORE UPDATE OF published
ON public.personality_assessments FOR EACH ROW WHEN (NOT NEW.published)
EXECUTE FUNCTION public.clear_unpublished_mbti_comparison();

-- Return only the pairwise aggregate from four complete dimensions. Raw answers
-- and dimension scores stay in the owner's assessment.
CREATE OR REPLACE FUNCTION public.questionnaire_mbti_similarities(p_candidates uuid[])
RETURNS TABLE (candidate_id uuid, similarity integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH dimensions AS MATERIALIZED (
    SELECT p.user_id, axis->>'key' AS dimension,
      CASE WHEN jsonb_typeof(axis->'positivePercent') = 'number'
        THEN (axis->>'positivePercent')::numeric END AS score
    FROM public.personality_assessments p
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(p.result->'breakdown') = 'array'
        THEN p.result->'breakdown' ELSE '[]'::jsonb END
    ) AS axis
    WHERE p.published AND p.allow_mbti_comparison AND p.questionnaire_version = 'luvora-v1'
      AND EXISTS (
        SELECT 1 FROM public.personality_assessments own
        WHERE own.user_id = auth.uid() AND own.published AND own.allow_mbti_comparison
      )
      AND axis->>'key' IN ('EI', 'SN', 'TF', 'JP')
      AND (
        p.user_id = auth.uid()
        OR (p.user_id = ANY(p_candidates) AND public.can_match_users(auth.uid(), p.user_id)
          AND NOT EXISTS (
            SELECT 1 FROM public.profile_browse_actions h WHERE h.action = 'hidden'
            AND (h.viewer_id, h.target_user_id) IN ((auth.uid(), p.user_id), (p.user_id, auth.uid()))
          ))
      )
  ), validated AS (
    SELECT user_id, dimension, min(score) AS score
    FROM dimensions
    GROUP BY user_id, dimension
    HAVING count(*) = 1 AND min(score) BETWEEN 0 AND 100
  )
  SELECT candidate.user_id, round(100 - avg(abs(viewer.score - candidate.score)))::integer
  FROM validated viewer JOIN validated candidate USING (dimension)
  WHERE viewer.user_id = auth.uid() AND candidate.user_id <> viewer.user_id
  GROUP BY candidate.user_id
  HAVING count(*) = 4;
$$;

REVOKE ALL ON FUNCTION public.questionnaire_mbti_similarities(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.questionnaire_mbti_similarities(uuid[]) TO service_role;

COMMIT;
