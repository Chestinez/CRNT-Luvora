const request = require('supertest');
const pool = require('../../src/db/pool');
const supabase = require('../../src/auth/supabase');
const app = require('../../src/app');
const { QUESTIONS } = require('../../src/data/compatibilityQuestions');

const viewer = 'eaff31d3-f020-4d35-83ac-000000000001';
const older = 'eaff31d3-f020-4d35-83ac-000000000002';
const closer = 'eaff31d3-f020-4d35-83ac-000000000003';
const other = 'eaff31d3-f020-4d35-83ac-000000000004';
const members = [viewer, older, closer, other];
const cookie = (id) => `luvora_access=${id}`;
const session = cookie(viewer);
const answers = Object.fromEntries(QUESTIONS.map((q) => [q.id, [q.options[0].value]]));

beforeAll(async () => {
  jest.spyOn(supabase, 'request').mockImplementation(async (_url, { token }) => ({ id: token }));
  for (const [id, age, region, goal, gender] of [
    [viewer, 29, 'SG', 'long-term', 'woman'],
    [older, 41, 'JP', 'casual', 'man'],
    [closer, 29, 'SG', 'long-term', 'woman'],
    [other, 29, 'AU', 'long-term', 'non-binary'],
  ]) {
    await pool.query(
      `INSERT INTO auth.users (id, email, raw_user_meta_data)
       VALUES ($1::uuid, $1::text || '@matching-preferences.test', '{}')`,
      [id],
    );
    await pool.query(
      `UPDATE public.profiles SET display_name = 'Matching Preference Fixture', gender = $5,
        date_of_birth = (current_date - make_interval(years => $2))::date,
        region_code = $3, relationship_goal = $4, is_discoverable = true,
        onboarding_completed_at = now() WHERE user_id = $1`,
      [id, age, region, goal, gender],
    );
    await pool.query(
      `INSERT INTO public.face_verifications (user_id, storage_path, status, reviewed_at)
       VALUES ($1::uuid, $1::text || '/fixture.jpg', 'approved', now())`,
      [id],
    );
    await pool.query(
      `INSERT INTO public.compatibility_assessments (user_id, answers, core_completed_at)
       VALUES ($1, $2, now())`,
      [id, JSON.stringify(answers)],
    );
  }
});

afterAll(async () => {
  jest.restoreAllMocks();
  try {
    await pool.query('DELETE FROM auth.users WHERE id = ANY($1::uuid[])', [members]);
  } finally {
    await pool.end();
  }
});

async function getMatches(query = '') {
  const { body } = await request(app)
    .get('/api/compatibility/recommendations' + query)
    .set('Cookie', session)
    .expect(200);
  return (body.profiles ?? body).filter(({ user_id }) => members.includes(user_id));
}

const ids = (profiles) => profiles.map(({ user_id }) => user_id);

test('saved soft profile preferences order recommendations and legacy quiz preferences stay archived', async () => {
  await pool.query('UPDATE public.profiles SET is_discoverable = false WHERE user_id = $1', [
    other,
  ]);
  expect(ids(await getMatches())).toEqual([older, closer]);
  await pool.query(
    'UPDATE public.user_preferences SET min_age = 27, max_age = 31, hard_age = false WHERE user_id = $1',
    [viewer],
  );

  await request(app)
    .put('/api/discovery/profiles/learning')
    .set('Cookie', session)
    .send({ enabled: true })
    .expect(200);
  for (const query of ['', '?mode=for-you&deck=1']) {
    const matches = await getMatches(query);
    expect(ids(matches)).toEqual([closer, older]);
    expect(matches.map(({ compatibility }) => compatibility.score)).toEqual([100, 100]);
    expect(matches[0]).not.toHaveProperty('stated_fit');
    expect(matches[0]).not.toHaveProperty('assessment');
  }

  await pool.query('UPDATE public.user_preferences SET hard_age = true WHERE user_id = $1', [
    viewer,
  ]);
  expect(ids(await getMatches())).toEqual([closer]);

  await pool.query(
    `UPDATE public.user_preferences SET min_age = 18, max_age = 100, preferred_regions = ARRAY['SG']
     WHERE user_id = $1`,
    [viewer],
  );
  expect(ids(await getMatches())).toEqual([closer, older]);

  await pool.query(
    `UPDATE public.user_preferences SET preferred_regions = '{}',
       preferred_relationship_goals = ARRAY['casual'] WHERE user_id = $1`,
    [older],
  );
  await pool.query(
    "UPDATE public.user_preferences SET preferred_regions = '{}' WHERE user_id = $1",
    [viewer],
  );
  // The other person's saved preference matters even when the viewer left that field open.
  expect(ids(await getMatches())).toEqual([closer, older]);

  await pool.query(
    `INSERT INTO public.preference_items (user_id, feature_key, desired_value)
       VALUES ($1, 'fixture_trait', 100)`,
    [viewer],
  );
  await pool.query(
    `INSERT INTO public.user_traits (user_id, trait_key, score)
       VALUES ($1, 'fixture_trait', 100), ($2, 'fixture_trait', 0)`,
    [older, closer],
  );
  await pool.query(
    "UPDATE public.user_preferences SET preferred_relationship_goals = '{}' WHERE user_id = $1",
    [older],
  );
  expect(ids(await getMatches())).toEqual([older, closer]);

  const legacy = { 'retired-question': { stillStored: true } };
  await pool.query(
    'UPDATE public.compatibility_assessments SET partner_preferences = $2 WHERE user_id = $1',
    [viewer, legacy],
  );
  const beforeUpdate = await request(app)
    .get('/api/compatibility/assessment')
    .set('Cookie', session)
    .expect(200);
  expect((await getMatches()).map(({ compatibility }) => compatibility.score)).toEqual([100, 100]);
  const saved = await request(app)
    .put('/api/compatibility/assessment')
    .set('Cookie', session)
    .send({
      action: 'complete',
      revision: beforeUpdate.body.assessment.revision,
      answers: { ...answers, 'goals-01': ['casual'] },
      skippedQuestionIds: [],
    })
    .expect(200);
  expect(saved.body.assessment.partner_preferences).toEqual(legacy);
  expect(
    (await getMatches('?mode=for-you&deck=1')).map(({ compatibility }) => compatibility.score),
  ).toEqual([90, 90]);
});

test('Male, Female, Both and older empty selections use reciprocal gender across both Discovery paths', async () => {
  await pool.query(
    `UPDATE public.profiles SET region_code = 'NZ', is_discoverable = true WHERE user_id = ANY($1)`,
    [members],
  );
  await pool.query(
    `UPDATE public.user_preferences SET preferred_regions = ARRAY['NZ'], hard_region = true
     WHERE user_id = $1`,
    [viewer],
  );
  const preferenceApi = '/api/compatibility/gender-preference';
  const browser = async () => {
    const { body } = await request(app)
      .get('/api/discovery/profiles/compatibility')
      .set('Cookie', session)
      .expect(200);
    return ids(body.profiles).sort();
  };
  const expectAllPaths = async (expected) => {
    expect(await browser()).toEqual(expected);
    expect(ids(await getMatches()).sort()).toEqual(expected);
    expect(ids(await getMatches('?mode=for-you&deck=1')).sort()).toEqual(expected);
  };
  await request(app).get(preferenceApi).set('Cookie', session).expect(200, { choice: null });
  await expectAllPaths([older, closer, other]);
  for (const [choice, expected] of [
    ['male', [older]],
    ['female', [closer]],
    ['both', [older, closer]],
  ]) {
    await request(app).put(preferenceApi).set('Cookie', session).send({ choice }).expect(200);
    await request(app).get(preferenceApi).set('Cookie', session).expect(200, { choice });
    await expectAllPaths(expected);
  }
  await pool.query('INSERT INTO public.blocks (blocker_id, blocked_id) VALUES ($1, $2)', [
    older,
    viewer,
  ]);
  await expectAllPaths([closer]);
  await pool.query('DELETE FROM public.blocks WHERE blocker_id = $1 AND blocked_id = $2', [
    older,
    viewer,
  ]);
  await pool.query(
    "INSERT INTO public.profile_browse_actions (viewer_id, target_user_id, action) VALUES ($1, $2, 'hidden')",
    [viewer, closer],
  );
  await expectAllPaths([older]);
  await pool.query(
    "DELETE FROM public.profile_browse_actions WHERE viewer_id = $1 AND target_user_id = $2 AND action = 'hidden'",
    [viewer, closer],
  );
  await request(app)
    .put(preferenceApi)
    .set('Cookie', cookie(older))
    .send({ choice: 'male' })
    .expect(200);
  await expectAllPaths([closer]);
  await request(app)
    .put(preferenceApi)
    .set('Cookie', cookie(closer))
    .send({ choice: 'male' })
    .expect(200);
  await expectAllPaths([]);
});

test('optional MBTI shows a separate aggregate only when both members opt in', async () => {
  await pool.query(
    "UPDATE public.user_preferences SET preferred_genders = '{}' WHERE user_id = ANY($1)",
    [[older, closer]],
  );
  const setComparison = (id, enabled) =>
    request(app).put('/api/personality/matching').set('Cookie', cookie(id)).send({ enabled });
  await setComparison(viewer, true).expect(409);
  for (const [id, type, scores] of [
    [viewer, 'ESFJ', [70, 65, 40, 85]],
    [older, 'ESFJ', [60, 60, 30, 70]],
  ]) {
    const breakdown = ['EI', 'SN', 'TF', 'JP'].map((key, index) => ({
      key,
      positivePercent: scores[index],
    }));
    await pool.query(
      `INSERT INTO public.personality_assessments (user_id, questionnaire_version, result, published)
       VALUES ($1, 'luvora-v1', $2, true)`,
      [id, { type, breakdown }],
    );
    await pool.query('UPDATE public.profiles SET mbti_type = $2 WHERE user_id = $1', [id, type]);
  }
  await setComparison(viewer, true).expect(200);
  const before = await getMatches();
  expect(before.find(({ user_id }) => user_id === older)).toMatchObject({ mbti_type: 'ESFJ' });
  expect(before.every((profile) => !Object.hasOwn(profile, 'mbti_similarity'))).toBe(true);
  await setComparison(older, true).expect(200);
  const after = await getMatches();
  expect(after).toEqual(
    before.map((profile) =>
      profile.user_id === older ? { ...profile, mbti_similarity: 90 } : profile,
    ),
  );
  const optedIn = after.find(({ user_id }) => user_id === older);
  expect(optedIn).not.toHaveProperty('breakdown');
  await setComparison(older, false).expect(200);
  expect(await getMatches()).toEqual(before);
});
