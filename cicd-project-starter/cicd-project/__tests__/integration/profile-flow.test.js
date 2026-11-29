const { randomUUID } = require('node:crypto');
const request = require('supertest');
const sharp = require('sharp');
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
const { createClient } = require('@supabase/supabase-js');
const app = require('../../src/app');
const pool = require('../../src/db/pool');
const supabase = require('../../src/auth/supabase');

const profilePath = '/api/profile-setup/me';
const browsePath = '/api/discovery/profiles';
const memberId = randomUUID();
const viewerId = randomUUID();
const memberSession = 'luvora_access=member-session';
const viewerSession = 'luvora_access=viewer-session';
const photoPath = `${browsePath}/${memberId}/photo`;
const download = jest.fn();

beforeAll(async () => {
  process.env.SUPABASE_URL = 'https://storage.example.test';
  process.env.SUPABASE_SECRET_KEY = 'test-only';
  const photo = await sharp({
    create: { width: 2, height: 2, channels: 3, background: 'black' },
  })
    .webp()
    .toBuffer();
  download.mockResolvedValue({ data: new Blob([photo], { type: 'image/webp' }) });
  createClient.mockReturnValue({ storage: { from: () => ({ download }) } });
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

test('Browse uses saved profile details after onboarding, opt-in and approval', async () => {
  await request(app).get(profilePath).expect('Cache-Control', 'no-store').expect(401);
  await request(app).get(photoPath).expect(401);
  const photo = () => request(app).get(photoPath).set('Cookie', viewerSession);
  const read = await request(app).get(profilePath).set('Cookie', memberSession).expect(200);
  expect(read.body.profile).toMatchObject({
    display_name: 'Profile Member',
    birthday: null,
    onboarding_complete: false,
    is_discoverable: false,
    has_primary_photo: false,
    compatibility_complete: false,
    verification_status: null,
  });
  expect(read.body.profile.interest_catalog).toContainEqual({ slug: 'hiking', label: 'Hiking' });
  const details = {
    display_name: 'Updated Name',
    gender: 'woman',
    bio: 'Weekend trails',
    region_code: 'SG',
    relationship_goal: 'long-term',
    interests: ['hiking'],
  };
  const change = { ...details, birthday: '1998-01-01', revision: read.body.profile.revision };
  const save = (body) =>
    request(app).patch(`${profilePath}/basics`).set('Cookie', memberSession).send(body);
  await save({ ...change, interests: ['missing_interest'] }).expect(400);
  await save({ ...change, user_id: viewerId }).expect(400);
  const saved = await save(change).expect(200);
  expect(saved.body.profile).toMatchObject({ ...details, onboarding_complete: false });
  await save(change).expect(409);

  await approveVerification(viewerId);
  const browse = () => request(app).get(browsePath).set('Cookie', viewerSession);
  await browse().expect(200, []);
  await pool.query(
    `INSERT INTO public.profile_photos (user_id, storage_path, is_primary)
     VALUES ($1::uuid, $1::text || '/primary.webp', true)`,
    [memberId],
  );
  let own = await request(app).get(profilePath).set('Cookie', memberSession).expect(200);
  expect(own.body.profile).toMatchObject({
    has_primary_photo: true,
    compatibility_complete: false,
    onboarding_complete: false,
  });
  await pool.query(
    `INSERT INTO public.compatibility_assessments (user_id, core_completed_at)
     VALUES ($1, now())`,
    [memberId],
  );
  own = await request(app).get(profilePath).set('Cookie', memberSession).expect(200);
  expect(own.body.profile).toMatchObject({
    compatibility_complete: true,
    onboarding_complete: true,
    is_discoverable: false,
  });
  await browse().expect(200, []);
  await photo().expect(404);
  await pool.query('UPDATE public.profiles SET is_discoverable = true WHERE user_id = $1', [
    memberId,
  ]);
  await browse().expect(200, []);
  await photo().expect(404);
  expect(download).not.toHaveBeenCalled();

  await approveVerification(memberId);
  const visible = await browse().expect(200);
  expect(visible.body).toEqual([expect.objectContaining({ user_id: memberId, ...details })]);
  expect(visible.body[0]).not.toHaveProperty('date_of_birth');
  expect(visible.body[0]).not.toHaveProperty('interest_catalog');
  expect(visible.body[0]).not.toHaveProperty('primary_photo_path');
  expect(visible.body[0].has_primary_photo).toBe(true);
  await photo()
    .expect('Content-Type', 'image/webp')
    .expect('Cache-Control', 'private, no-store')
    .expect('Cross-Origin-Resource-Policy', 'same-origin')
    .expect(200);
  expect(download.mock.calls[0][0]).toBe(`${memberId}/primary.webp`);
  await request(app)
    .get(`${browsePath}/${viewerId}/photo`)
    .set('Cookie', memberSession)
    .expect(404);
  const ranked = await request(app)
    .get(`${browsePath}/compatibility`)
    .set('Cookie', viewerSession)
    .expect(200);
  expect(ranked.body.profiles).toEqual([
    expect.objectContaining({ user_id: memberId, has_primary_photo: true, ...details }),
  ]);

  own = await request(app).get(profilePath).set('Cookie', memberSession).expect(200);
  expect(own.body.profile).toMatchObject({
    verification_status: 'approved',
    is_discoverable: true,
  });
  const basicsOnly = {
    display_name: 'Updated Name',
    birthday: change.birthday,
    gender: details.gender,
    revision: own.body.profile.revision,
  };
  const unchangedExtras = await save(basicsOnly).expect(200);
  expect(unchangedExtras.body.profile).toMatchObject(details);
  await save({
    ...basicsOnly,
    revision: unchangedExtras.body.profile.revision,
    region_code: '',
    interests: [],
  }).expect(200);
  const updated = await browse().expect(200);
  expect(updated.body[0]).toMatchObject({ interests: [], region_code: null });

  await pool.query('INSERT INTO public.blocks (blocker_id, blocked_id) VALUES ($1, $2)', [
    memberId,
    viewerId,
  ]);
  await photo().expect(404);
  expect(download).toHaveBeenCalledTimes(1);
});
