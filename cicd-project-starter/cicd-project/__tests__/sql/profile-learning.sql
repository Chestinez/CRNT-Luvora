-- Run with npm run test:integration or after the migrations using psql -v ON_ERROR_STOP=1.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL TIME ZONE 'UTC';

DO $$
<<learning_case>>
DECLARE
  viewer uuid := '9b600000-0000-4000-8000-000000000001';
  quiet uuid := '9b600000-0000-4000-8000-000000000002';
  outdoors uuid := '9b600000-0000-4000-8000-000000000003';
  source uuid := '9b600000-0000-4000-8000-000000000004';
  other_viewer uuid := '9b600000-0000-4000-8000-000000000036';
  mode jsonb := '{"mode":"for-you"}';
  candidate uuid;
  snapshot uuid;
  base_snapshot uuid;
  request_id uuid;
  first_id uuid;
  initial_confidence double precision;
  following_confidence double precision;
BEGIN
  INSERT INTO public.interests (slug, label) VALUES
    ('learning_test_trails', 'Learning test trails'), ('learning_test_books', 'Learning test books');
  FOR n IN 1..36 LOOP
    candidate := ('9b600000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
    INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (candidate, 'profile-learning-' || n || '@example.test', '{}'::jsonb);
    UPDATE public.profiles SET
      date_of_birth = (current_date - interval '26 years')::date,
      gender = CASE WHEN n IN (1, 36) THEN 'learning-test-viewer' ELSE 'learning-test-candidate' END,
      region_code = 'SG', relationship_goal = 'long-term', onboarding_completed_at = now(),
      is_discoverable = true WHERE user_id = candidate;
    UPDATE public.user_preferences SET
      preferred_genders = ARRAY[CASE WHEN n IN (1, 36)
        THEN 'learning-test-candidate' ELSE 'learning-test-viewer' END],
      preferred_regions = ARRAY['SG'], preferred_relationship_goals = ARRAY['casual'],
      use_shared_interests = false WHERE user_id = candidate;
    INSERT INTO public.user_traits (user_id, trait_key, score)
    VALUES (candidate, 'learning_test_activity', CASE WHEN n IN (1, 3, 4, 36) THEN 80 ELSE 20 END);
    INSERT INTO public.user_interests (user_id, interest_id)
    SELECT candidate, id FROM public.interests WHERE slug = CASE WHEN n IN (1, 3, 4, 36)
      THEN 'learning_test_trails' ELSE 'learning_test_books' END;
    INSERT INTO public.face_verifications (user_id, storage_path, status, provider, reviewed_at)
    VALUES (candidate, candidate::text || '/fixture.jpg', 'approved', 'learning_test', now());
  END LOOP;

  ASSERT NOT has_table_privilege('authenticated', 'public.profile_learning_evidence', 'SELECT');
  ASSERT NOT has_function_privilege('authenticated', 'public.profile_learning_models(uuid[])', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.questionnaire_learning_signals(uuid[])', 'EXECUTE');
  ASSERT has_function_privilege('service_role', 'public.questionnaire_learning_signals(uuid[])', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.manage_profile_learning(boolean,boolean)', 'EXECUTE');
  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  SET LOCAL ROLE authenticated;
  ASSERT NOT public.manage_profile_learning(NULL, false), 'consent defaults to off';
  INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action)
  VALUES (viewer, quiet, 'saved');
  ASSERT public.manage_profile_learning(true, false);
  SELECT (p.profile).user_id INTO first_id FROM public.list_compatible_profiles(NULL, 0, mode) p
  ORDER BY item_position LIMIT 1;
  ASSERT first_id = quiet, 'cold start follows Compatibility';

  INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action) VALUES (viewer, source, 'saved');
  INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action) VALUES (viewer, source, 'saved')
  ON CONFLICT DO NOTHING;
  RESET ROLE;
  ASSERT (SELECT count(*) FROM public.profile_learning_evidence WHERE viewer_id = viewer) = 1,
    'pre-consent and duplicate Likes must not create evidence';
  UPDATE public.user_traits SET score = 20
  WHERE user_id = learning_case.source AND trait_key = 'learning_test_activity';
  ASSERT (SELECT (traits->>'learning_test_activity')::numeric FROM public.profile_learning_evidence
    WHERE viewer_id = viewer AND target_id = source) = 80, 'existing evidence preserves the action-time traits';
  SELECT confidence INTO initial_confidence FROM public.profile_learning_models(ARRAY[viewer]) WHERE window_days = 30;
  ASSERT initial_confidence > 0;
  ASSERT EXISTS (
    SELECT FROM public.questionnaire_learning_signals(ARRAY[outdoors]) WHERE forward AND affinity > 0
  ), 'a Like supplies positive rank evidence on a similar eligible profile';
  UPDATE public.profile_learning_evidence SET recorded_at = statement_timestamp() - interval '30 days'
  WHERE viewer_id = viewer;
  SELECT confidence INTO following_confidence FROM public.profile_learning_models(ARRAY[viewer]) WHERE window_days = 30;
  ASSERT abs(following_confidence / initial_confidence - 0.5) < 0.000001, 'short window halves after 30 days';
  ASSERT (SELECT confidence FROM public.profile_learning_models(ARRAY[viewer]) WHERE window_days = 120)
    > following_confidence, 'the long window decays more slowly';

  SET LOCAL ROLE authenticated;
  SELECT (p.profile).user_id, p.snapshot_id INTO first_id, snapshot
  FROM public.list_compatible_profiles(NULL, 0, mode) p ORDER BY item_position LIMIT 1;
  ASSERT first_id = outdoors AND snapshot IS NOT NULL, 'a Like boosts similar profiles on refresh';
  ASSERT (SELECT count(*) FROM public.list_compatible_profiles(snapshot, 30, mode)) = 4;
  ASSERT NOT EXISTS (SELECT FROM public.list_compatible_profiles(NULL, 0, mode) WHERE alignment <> 50),
    'displayed alignment remains stated alignment';
  SELECT (p.profile).user_id, p.snapshot_id INTO first_id, base_snapshot
  FROM public.list_compatible_profiles(NULL, 0, '{}') p ORDER BY item_position LIMIT 1;
  ASSERT first_id = quiet, 'Compatibility stays independent';

  INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action) VALUES (viewer, source, 'hidden');
  SELECT (p.profile).user_id INTO first_id FROM public.list_compatible_profiles(NULL, 0, mode) p
  ORDER BY item_position LIMIT 1;
  ASSERT first_id = quiet, 'a hidden source contributes no evidence';
  DELETE FROM public.profile_browse_actions WHERE viewer_id = viewer AND target_user_id = source AND action = 'hidden';
  DELETE FROM public.profile_browse_actions WHERE viewer_id = viewer AND target_user_id = source AND action = 'saved';
  SELECT (p.profile).user_id INTO first_id FROM public.list_compatible_profiles(NULL, 0, mode) p
  ORDER BY item_position LIMIT 1;
  ASSERT first_id = quiet, 'unlike reverses learned evidence on refresh';

  RESET ROLE;
  UPDATE public.user_traits SET score = 80
  WHERE user_id = learning_case.source AND trait_key = 'learning_test_activity';
  SET LOCAL ROLE authenticated;
  INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action) VALUES (viewer, source, 'saved');
  SELECT (public.send_match_request(source)).id INTO request_id;
  ASSERT (public.send_match_request(source)).id = request_id, 'a request retry reuses the request';
  RESET ROLE;
  SELECT confidence INTO following_confidence FROM public.profile_learning_models(ARRAY[viewer]) WHERE window_days = 30;
  ASSERT abs(following_confidence / initial_confidence - 5) < 0.000001,
    'a request replaces the Like weight for the same target';
  SET LOCAL ROLE authenticated;
  ASSERT public.manage_profile_learning(NULL, true), 'reset preserves opt-in';
  ASSERT EXISTS (SELECT FROM public.profile_browse_actions WHERE viewer_id = viewer AND target_user_id = source
    AND action = 'saved'), 'reset preserves bookmarks';
  BEGIN
    PERFORM public.list_compatible_profiles(snapshot, 30, mode);
    RAISE EXCEPTION 'reset left the personalized cursor readable';
  EXCEPTION WHEN SQLSTATE 'LV410' THEN NULL;
  END;
  ASSERT (SELECT count(*) FROM public.list_compatible_profiles(base_snapshot, 30, '{}')) = 4,
    'reset preserves structured cursors';

  PERFORM set_config('request.jwt.claim.sub', outdoors::text, true);
  ASSERT public.manage_profile_learning(true, false);
  PERFORM public.send_match_request(other_viewer);
  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  RESET ROLE;
  ASSERT NOT EXISTS (SELECT FROM public.questionnaire_learning_signals(ARRAY[outdoors])),
    'a reset viewer receives the questionnaire order even when another person has evidence';
  SET LOCAL ROLE authenticated;
  SELECT (p.profile).user_id, p.snapshot_id INTO first_id, snapshot
  FROM public.list_compatible_profiles(NULL, 0, mode) p ORDER BY item_position LIMIT 1;
  ASSERT first_id = outdoors, 'consented evidence from the other direction contributes';
  PERFORM set_config('request.jwt.claim.sub', outdoors::text, true);
  ASSERT NOT public.manage_profile_learning(false, false);
  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  BEGIN
    PERFORM public.list_compatible_profiles(snapshot, 30, mode);
    RAISE EXCEPTION 'candidate opt-out left an affected cursor readable';
  EXCEPTION WHEN SQLSTATE 'LV410' THEN NULL;
  END;
  SELECT (p.profile).user_id INTO first_id FROM public.list_compatible_profiles(NULL, 0, mode) p
  ORDER BY item_position LIMIT 1;
  ASSERT first_id = quiet, 'after opt-out, the other direction supplies no evidence';
  RESET ROLE;
  ASSERT NOT EXISTS (SELECT FROM public.profile_learning_evidence WHERE viewer_id IN (viewer, outdoors));

  -- Give every candidate full stated alignment. Quiet has features, but none overlap with the Like.
  UPDATE public.user_preferences SET preferred_relationship_goals = ARRAY['long-term']
  WHERE user_id BETWEEN viewer AND other_viewer;
  UPDATE public.user_traits SET trait_key = 'learning_test_quiet' WHERE user_id = quiet;
  SET LOCAL ROLE authenticated;
  DELETE FROM public.profile_browse_actions WHERE viewer_id = viewer AND target_user_id = source AND action = 'saved';
  INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action) VALUES (viewer, source, 'saved');
  SELECT (p.profile).user_id INTO first_id FROM public.list_compatible_profiles(NULL, 0, mode) p
  ORDER BY item_position LIMIT 1;
  ASSERT first_id = quiet, 'no feature overlap preserves full stated fit in For You';

  -- This request is weaker than the fresh Like at 30 days and stronger at 120 days.
  RESET ROLE;
  INSERT INTO public.profile_learning_evidence (viewer_id, target_id, signal, recorded_at, traits, interests)
  VALUES (viewer, source, 'request', statement_timestamp() - interval '90 days',
    '{"learning_test_request":80}', ARRAY['learning_test_books']);
  ASSERT (SELECT traits ? 'learning_test_activity' AND NOT traits ? 'learning_test_request'
    AND interests ? 'learning_test_trails' AND NOT interests ? 'learning_test_books'
    AND abs(confidence - (0.20 / 5 / 4 / 3)) < 0.000001
    FROM public.profile_learning_models(ARRAY[viewer]) WHERE window_days = 30),
    'only the recent Like contributes to the short window';
  ASSERT (SELECT traits ? 'learning_test_request' AND NOT traits ? 'learning_test_activity'
    AND interests ? 'learning_test_books' AND NOT interests ? 'learning_test_trails'
    AND abs(confidence - (power(2.0, -90.0 / 120) / 5 / 4 / 3)) < 0.000001
    FROM public.profile_learning_models(ARRAY[viewer]) WHERE window_days = 120),
    'only the older request contributes to the long window';
  ASSERT (SELECT public.profile_learning_fit('{"learning_test_activity":80}', ARRAY['learning_test_trails'],
    traits, interests) IS NULL FROM public.profile_learning_models(ARRAY[viewer]) WHERE window_days = 120),
    'a candidate can have overlap in one window and no learned fit in the other';
  INSERT INTO public.user_interests (user_id, interest_id)
  SELECT source, id FROM public.interests WHERE slug = 'learning_test_books';
  ASSERT (SELECT min(ordinality) FILTER (WHERE r.user_id = outdoors)
      < min(ordinality) FILTER (WHERE r.user_id = source)
    FROM public.rank_profile_feed('alignment', 0, false, 18, 120, true) WITH ORDINALITY r),
    'only the overlapping window adjusts stated fit for a partial match';
END;
$$;

SELECT 'profile learning assertions passed' AS result;
ROLLBACK;
