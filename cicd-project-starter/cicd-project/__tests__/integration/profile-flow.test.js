const { randomUUID } = require('node:crypto');
const request = require('supertest');
const app = require('../../src/app');
const pool = require('../../src/db/pool');
const supabase = require('../../src/auth/supabase');

const profilePath = '/api/profiles/me';
const browsePath = '/api/discovery/profiles';
const memberId = randomUUID();
const viewerId = randomUUID();
const memberSession = 'luvora_access=member-session';
const viewerSession = 'luvora_access=viewer-session';

beforeAll(async () => {
  await pool.query(
    `INSERT INTO auth.users (id, email, raw_user_meta_data)
     VALUES ($1, 'profile-member@example.test', '{"display_name":"Profile Member"}'),
            ($2, 'profile-viewer@example.test', '{"display_name":"Profile Viewer"}')`,
    [memberId, viewerId],
  );
  await pool.query(
    `UPDATE public.profiles SET date_of_birth = '1998-01-01',
            is_discoverable = true, onboarding_completed_at = now()
      WHERE user_id = $1`,
    [viewerId],
  );
  jest.spyOn(supabase, 'request').mockImplementation(async (endpoint, { token }) => {
    expect(endpoint).toBe('/auth/v1/user');
    if (token === 'member-session') return { id: memberId };
    expect(token).toBe('viewer-session');
    return { id: viewerId };
  });
});

afterAll(async () => {
  jest.restoreAllMocks();
  await pool.end();
});

async function approveVerification(userId) {
  await pool.query(
    `INSERT INTO public.face_verifications (user_id, storage_path, status, reviewed_at)
     VALUES ($1::uuid, $1::text || '/test-verification.jpg', 'approved', now())`,
    [userId],
  );
}

test('a signed-in profile becomes eligible for live Browse after approval and opt-in', async () => {
  await request(app).get(profilePath).expect('Cache-Control', 'no-store').expect(401);
  const read = await request(app).get(profilePath).set('Cookie', memberSession).expect(200);
  expect(read.body.profile).toMatchObject({
    display_name: 'Profile Member',
    has_date_of_birth: false,
    onboarding_complete: false,
    is_discoverable: false,
  });
  expect(read.body.interestCatalog).toContainEqual({ slug: 'hiking', label: 'Hiking' });

  const details = { display_name: 'Updated Name', bio: 'Weekend trails', interests: ['hiking'] };
  const save = (body) => request(app).put(profilePath).set('Cookie', memberSession).send(body);
  await save(details).expect(409);
  await save({ ...details, date_of_birth: '1998-01-01', interests: ['missing_interest'] }).expect(
    400,
  );
  await save({ ...details, date_of_birth: '1998-01-01', is_discoverable: true, user_id: viewerId })
    .expect(200)
    .expect(({ body }) => {
      expect(body.profile).toMatchObject({
        ...details,
        has_date_of_birth: true,
        onboarding_complete: true,
        is_discoverable: false,
      });
    });

  await approveVerification(viewerId);
  const browse = () => request(app).get(browsePath).set('Cookie', viewerSession);
  await browse().expect(200, []);
  await pool.query('UPDATE public.profiles SET is_discoverable = true WHERE user_id = $1', [
    memberId,
  ]);
  await browse().expect(200, []);

  await approveVerification(memberId);
  const visible = await browse().expect(200);
  expect(visible.body).toEqual([expect.objectContaining({ user_id: memberId, ...details })]);
  expect(visible.body[0]).not.toHaveProperty('date_of_birth');
  const ranked = await request(app)
    .get(`${browsePath}/compatibility`)
    .set('Cookie', viewerSession)
    .expect(200);
  expect(ranked.body.profiles).toEqual([
    expect.objectContaining({ user_id: memberId, ...details }),
  ]);

  await save({ ...details, interests: [] }).expect(200);
  const updated = await browse().expect(200);
  expect(updated.body[0].interests).toEqual([]);
});
