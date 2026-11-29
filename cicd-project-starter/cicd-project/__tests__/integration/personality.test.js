const { randomUUID } = require('node:crypto');
const request = require('supertest');
const app = require('../../src/app');
const pool = require('../../src/db/pool');
const supabase = require('../../src/auth/supabase');
const { dimensions, questions } = require('../../src/public/personality/personality-data');

const assessmentPath = '/api/personality/assessment';
const firstUser = randomUUID();
const secondUser = randomUUID();

beforeAll(async () => {
  await pool.query(
    `INSERT INTO auth.users (id, email, raw_user_meta_data)
     VALUES ($1, 'quiz-first@example.test', '{"display_name":"Quiz First"}'),
            ($2, 'quiz-second@example.test', '{"display_name":"Quiz Second"}')`,
    [firstUser, secondUser],
  );
  jest.spyOn(supabase, 'request').mockImplementation(async (endpoint, { token }) => {
    expect(endpoint).toBe('/auth/v1/user');
    if (token === 'first-session') return { id: firstUser };
    expect(token).toBe('second-session');
    return { id: secondUser };
  });
});

afterAll(async () => {
  jest.restoreAllMocks();
  await pool.end();
});

test('personality assessment requires a session', async () => {
  await request(app).get(assessmentPath).expect('Cache-Control', 'no-store').expect(401);
  expect(supabase.request).not.toHaveBeenCalled();
});

test('a signed-in user can publish and remove their type while answers stay private', async () => {
  const firstSession = 'luvora_access=first-session';
  const secondSession = 'luvora_access=second-session';
  const started = await request(app).post(assessmentPath).set('Cookie', firstSession).expect(201);
  expect(started.body.assessment.user_id).toBe(firstUser);

  const preferred = new Set('INFJ');
  const directions = new Map(
    dimensions.map(({ key, positive }) => [key, preferred.has(positive) ? 1 : -1]),
  );
  const answers = Object.fromEntries(
    questions.map(({ id, dimension, direction }) => [
      id,
      2 * direction * directions.get(dimension),
    ]),
  );
  const published = await request(app)
    .put(assessmentPath)
    .set('Cookie', firstSession)
    .send({
      action: 'publish',
      revision: started.body.assessment.revision,
      answers,
    })
    .expect(200);
  expect(published.body.assessment.result.type).toBe('INFJ');

  await request(app).get(assessmentPath).set('Cookie', secondSession).expect(200, {
    assessment: null,
  });

  const profileType = async () => {
    const { rows } = await pool.query('SELECT mbti_type FROM public.profiles WHERE user_id = $1', [
      firstUser,
    ]);
    return rows[0].mbti_type;
  };
  expect(await profileType()).toBe('INFJ');

  await request(app)
    .delete(assessmentPath)
    .set('Cookie', firstSession)
    .send({ revision: published.body.assessment.revision })
    .expect(204);
  expect(await profileType()).toBeNull();
});
