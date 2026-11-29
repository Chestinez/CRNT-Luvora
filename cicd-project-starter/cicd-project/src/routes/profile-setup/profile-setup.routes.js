const express = require('express');
const createError = require('http-errors');
const withViewer = require('../../db/with-viewer');
const { skipFaceVerification } = require('../../db/dev-face-verification');
const { getViewerId } = require('../../controllers/viewer');

const router = express.Router();
const columns = `display_name, to_char(date_of_birth, 'YYYY-MM-DD') AS birthday,
  gender, pronouns, bio, zodiac_sign, extract(year FROM age(current_date, date_of_birth))::int AS age,
  to_char(current_date - interval '18 years', 'YYYY-MM-DD') AS latest_birthday,
  to_char(current_date, 'YYYY-MM-DD') AS today, updated_at::text AS revision,
  region_code, relationship_goal, is_discoverable,
  onboarding_completed_at IS NOT NULL AS onboarding_complete,
  EXISTS (SELECT 1 FROM public.profile_photos
      WHERE user_id = p.user_id AND is_primary) AS has_primary_photo,
  EXISTS (SELECT 1 FROM public.compatibility_assessments
      WHERE user_id = p.user_id AND core_completed_at IS NOT NULL) AS compatibility_complete,
  (SELECT status FROM public.face_verifications WHERE user_id = p.user_id
      ORDER BY submitted_at DESC, id DESC LIMIT 1) AS verification_status,
  ${skipFaceVerification ? 'public.face_verification_required()' : 'true'} AS verification_required,
  ARRAY(SELECT i.slug FROM public.user_interests ui JOIN public.interests i ON i.id = ui.interest_id
      WHERE ui.user_id = p.user_id ORDER BY i.slug) AS interests,
  (SELECT coalesce(json_agg(json_build_object('slug', i.slug, 'label', i.label) ORDER BY i.label, i.slug), '[]')
      FROM public.interests i) AS interest_catalog`;

function clean(value, label, limit) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    [...value.trim()].length > limit ||
    /\p{Cc}/u.test(value)
  ) {
    throw createError(400, `Enter a valid ${label} (up to ${limit} characters).`);
  }
  return value.trim();
}

function basics(body) {
  const fields = [
    'display_name',
    'birthday',
    'gender',
    'pronouns',
    'bio',
    'revision',
    'region_code',
    'relationship_goal',
    'interests',
  ];
  if (!body || Object.keys(body).some((key) => !fields.includes(key))) {
    throw createError(400, 'Send only your profile basics.');
  }
  if (
    body.bio !== undefined &&
    (typeof body.bio !== 'string' ||
      Array.from(body.bio.trim()).length > 150 ||
      /\p{Cc}/u.test(body.bio.replace(/\r?\n/g, '')))
  )
    throw createError(400, 'Use up to 150 characters for your bio.');
  const dob = body.birthday;
  const parsed = new Date(typeof dob === 'string' ? dob + 'T00:00:00Z' : NaN);
  if (
    typeof dob !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dob) ||
    dob.startsWith('0000') ||
    !Number.isFinite(+parsed) ||
    parsed.toISOString().slice(0, 10) !== dob
  ) {
    throw createError(400, 'Enter a valid birthday.');
  }
  if (
    body.interests !== undefined &&
    (!Array.isArray(body.interests) ||
      body.interests.some(
        (slug) => typeof slug !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(slug),
      ))
  ) {
    throw createError(400, 'Choose interests from the profile list.');
  }
  return {
    name: clean(body.display_name, 'display name', 80),
    dob,
    bio: body.bio?.trim().replace(/\r\n/g, '\n'),
    gender: clean(body.gender, 'gender', 40),
    pronouns:
      body.pronouns == null || body.pronouns === '' ? null : clean(body.pronouns, 'pronouns', 40),
    revision: clean(body.revision, 'profile revision', 80),
    region: optionalText(body.region_code, 'region code', 40)?.toUpperCase(),
    goal: optionalText(body.relationship_goal, 'relationship goal', 80),
    interests: body.interests && [...new Set(body.interests)],
  };
}

function optionalText(value, label, limit) {
  if (value === undefined || value === null || value === '') return;
  return clean(value, label, limit);
}

async function read(db, id, lock = false) {
  const { rows } = await db.query(
    `SELECT ${columns} FROM public.profiles p WHERE p.user_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  if (!rows.length)
    throw createError(404, 'Finish creating your account before setting up a profile.');
  return rows[0];
}

async function saveInterests(db, id, slugs) {
  const { rows } = await db.query('SELECT id FROM public.interests WHERE slug = ANY($1::text[])', [
    slugs,
  ]);
  if (rows.length !== slugs.length)
    throw createError(400, 'Choose interests from the profile list.');
  const ids = rows.map((row) => row.id);
  await db.query(
    'DELETE FROM public.user_interests WHERE user_id = $1 AND NOT (interest_id = ANY($2::uuid[]))',
    [id, ids],
  );
  await db.query(
    `INSERT INTO public.user_interests (user_id, interest_id)
     SELECT $1, id FROM unnest($2::uuid[]) AS interest(id) ON CONFLICT DO NOTHING`,
    [id, ids],
  );
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.locals.viewer = getViewerId(req);
  next();
});

router.get('/me', async (_req, res) => {
  const id = res.locals.viewer;
  res.json({ profile: await withViewer(id, (db) => read(db, id)) });
});

router.patch('/me/basics', async (req, res) => {
  const id = res.locals.viewer;
  const input = basics(req.body);
  const profile = await withViewer(id, async (db) => {
    const current = await read(db, id, true);
    if (input.dob > current.latest_birthday)
      throw createError(400, 'You must be at least 18 to use Luvora.');
    if (input.revision !== current.revision)
      throw createError(409, 'Your profile changed. Reload to edit the latest version.');
    await db.query(
      `UPDATE public.profiles SET display_name = $2, date_of_birth = $3::date,
         gender = $4, pronouns = $5, bio = NULLIF(COALESCE($6, bio), ''),
         region_code = CASE WHEN $7::boolean THEN $8 ELSE region_code END,
         relationship_goal = CASE WHEN $9::boolean THEN $10 ELSE relationship_goal END,
         updated_at = clock_timestamp()
       WHERE user_id = $1`,
      [
        id,
        input.name,
        input.dob,
        input.gender,
        input.pronouns,
        input.bio ?? null,
        Object.hasOwn(req.body, 'region_code'),
        input.region ?? null,
        Object.hasOwn(req.body, 'relationship_goal'),
        input.goal ?? null,
      ],
    );
    if (input.interests) await saveInterests(db, id, input.interests);
    return read(db, id);
  });
  res.json({ profile });
});

module.exports = router;
