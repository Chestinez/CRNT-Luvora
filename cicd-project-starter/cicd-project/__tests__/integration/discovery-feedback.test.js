const { randomUUID } = require('node:crypto');
const request = require('supertest');
const pool = require('../../src/db/pool');
const supabase = require('../../src/auth/supabase');
const app = require('../../src/app');
const { QUESTIONS } = require('../../src/data/compatibilityQuestions');

const [viewer, target, other] = [randomUUID(), randomUUID(), randomUUID()];
const profileApi = '/api/discovery/profiles';
const recommendationApi = '/api/compatibility/recommendations?mode=for-you';
const connectionApi = '/api/discovery/connections/requests';
const session = (id) => `luvora_access=${id}`;

beforeAll(async () => {
  jest
    .spyOn(supabase, 'request')
    .mockImplementation(async (_endpoint, { token }) => ({ id: token }));
  const ids = [viewer, target, other];
  await pool.query(
    `INSERT INTO auth.users (id, email, raw_user_meta_data)
     SELECT id, id || '@discovery-feedback.test', '{}'::jsonb FROM unnest($1::uuid[]) AS id`,
    [ids],
  );
  for (const id of ids) {
    await pool.query(
      `UPDATE public.profiles SET display_name = 'Feedback Fixture', date_of_birth = '1998-01-01',
        gender = 'woman', is_discoverable = true, onboarding_completed_at = now() WHERE user_id = $1`,
      [id],
    );
    await pool.query(
      `INSERT INTO public.face_verifications (user_id, storage_path, status, reviewed_at)
       VALUES ($1::uuid, $1::text || '/fixture.jpg', 'approved', now())`,
      [id],
    );
    await pool.query(
      `INSERT INTO public.compatibility_assessments (user_id, answers, core_completed_at)
       VALUES ($1, $2, now())`,
      [id, JSON.stringify(Object.fromEntries(QUESTIONS.map((q) => [q.id, [q.options[0].value]])))],
    );
  }
  await pool.query(
    `INSERT INTO public.user_interests (user_id, interest_id)
     SELECT $1, id FROM public.interests WHERE slug = 'hiking'`,
    [target],
  );
});

afterAll(async () => {
  jest.restoreAllMocks();
  try {
    await pool.query('DELETE FROM auth.users WHERE id = ANY($1::uuid[])', [
      [viewer, target, other],
    ]);
  } finally {
    await pool.end();
  }
});

test('For You keeps private, opt-in interest and outcome data tied to delivered profiles', async () => {
  const setting = (method) =>
    request(app)
      [method](profileApi + '/learning')
      .set('Cookie', session(viewer));
  const deck = () =>
    request(app)
      .get(recommendationApi + '&deck=1')
      .set('Cookie', session(viewer));
  const vote = (method) =>
    request(app)
      [method](`${profileApi}/${target}/interest-feedback`)
      .set('Cookie', session(viewer));
  const view = (id, deckId, targetId) =>
    request(app)
      .post(profileApi + '/recommendation-views')
      .set('Cookie', session(id))
      .send({ deckId, targetId });

  await vote('put').send({ interest: 'hiking' }).expect(403);
  const disabled = await deck().expect(200);
  expect(disabled.body.feedback).toBeNull();
  await setting('put').send({ enabled: true }).expect(200, { enabled: true });

  const first = await deck().expect(200);
  const { deck: deckId } = first.body.feedback;
  expect(first.body.profiles.some((profile) => profile.user_id === target)).toBe(true);
  const targetRank = first.body.profiles.findIndex((profile) => profile.user_id === target) + 1;
  await vote('put').send({ interest: 'music' }).expect(404);
  await vote('put').send({ interest: 'hiking' }).expect(204);
  await vote('put').send({ interest: 'hiking' }).expect(204);
  expect((await deck()).body.feedback.interests).toEqual(['hiking']);
  await vote('delete').send({ interest: 'hiking' }).expect(204);
  expect((await deck()).body.feedback.interests).toEqual([]);
  await vote('put').send({ interest: 'hiking' }).expect(204);

  await request(app)
    .put(profileApi + '/learning')
    .set('Cookie', session(other))
    .send({ enabled: true })
    .expect(200);
  await view(other, deckId, target).expect(204);
  await view(viewer, deckId, randomUUID()).expect(204);
  await view(viewer, deckId, target).expect(204);
  await view(viewer, deckId, target).expect(204);
  const outcomes = () => pool.query('SELECT * FROM public.profile_recommendation_outcomes');
  expect((await outcomes()).rows).toEqual([
    expect.objectContaining({
      viewer_id: viewer,
      target_id: target,
      position: targetRank,
      ranking_version: 'questionnaire-v2',
      request_id: null,
      accepted_at: null,
    }),
  ]);
  const invitation = await request(app)
    .post(connectionApi)
    .set('Cookie', session(viewer))
    .send({ targetId: target, deckId })
    .expect(200);
  expect((await outcomes()).rows).toEqual([
    expect.objectContaining({ request_id: invitation.body.id, accepted_at: null }),
  ]);
  await request(app)
    .post(`${connectionApi}/${invitation.body.id}/accept`)
    .set('Cookie', session(target))
    .send({})
    .expect(204);
  expect((await outcomes()).rows).toEqual([
    expect.objectContaining({ request_id: invitation.body.id, accepted_at: expect.any(Date) }),
  ]);
  await setting('delete').send({}).expect(200, { enabled: true });
  expect((await outcomes()).rows).toEqual([]);
  expect((await pool.query('SELECT * FROM public.profile_interest_feedback')).rows).toEqual([]);
  expect(
    (
      await pool.query('SELECT status FROM public.match_requests WHERE id = $1', [
        invitation.body.id,
      ])
    ).rows,
  ).toEqual([{ status: 'accepted' }]);
});
