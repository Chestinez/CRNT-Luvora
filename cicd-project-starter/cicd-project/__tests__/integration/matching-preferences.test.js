const request = require('supertest');
const pool = require('../../src/db/pool');
const supabase = require('../../src/auth/supabase');
const app = require('../../src/app');
const { QUESTIONS } = require('../../src/data/compatibilityQuestions');

const viewer = 'eaff31d3-f020-4d35-83ac-000000000001';
const older = 'eaff31d3-f020-4d35-83ac-000000000002';
const closer = 'eaff31d3-f020-4d35-83ac-000000000003';
const members = [viewer, older, closer];
const session = 'luvora_access=matching-preferences-viewer';
const answers = Object.fromEntries(QUESTIONS.map((q) => [q.id, [q.options[0].value]]));

beforeAll(async () => {
  jest.spyOn(supabase, 'request').mockResolvedValue({ id: viewer });
  for (const [id, age, region, goal] of [
    [viewer, 29, 'SG', 'long-term'],
    [older, 41, 'JP', 'casual'],
    [closer, 29, 'SG', 'long-term'],
  ]) {
    await pool.query(
      `INSERT INTO auth.users (id, email, raw_user_meta_data)
       VALUES ($1::uuid, $1::text || '@matching-preferences.test', '{}')`,
      [id],
    );
    await pool.query(
      `UPDATE public.profiles SET display_name = 'Matching Preference Fixture', gender = 'woman',
        date_of_birth = (current_date - make_interval(years => $2))::date,
        region_code = $3, relationship_goal = $4, is_discoverable = true,
        onboarding_completed_at = now() WHERE user_id = $1`,
      [id, age, region, goal],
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

test('saved profile and quiz preferences reach Compatibility and For You as separate inputs', async () => {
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

  const beforeUpdate = await request(app)
    .get('/api/compatibility/assessment')
    .set('Cookie', session)
    .expect(200);
  const preference = { 'goals-01': { accepted: ['casual'], importance: 3, dealbreaker: true } };
  await request(app)
    .put('/api/compatibility/assessment')
    .set('Cookie', session)
    .send({
      action: 'complete',
      revision: beforeUpdate.body.assessment.revision,
      answers,
      partnerPreferences: preference,
      skippedQuestionIds: [],
    })
    .expect(200);
  // Both candidates answered the first option ('serious'), so neither meets this dealbreaker.
  expect(ids(await getMatches('?mode=for-you&deck=1'))).toEqual([]);
});
