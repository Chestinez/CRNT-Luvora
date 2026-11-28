const express = require('express');
const createError = require('http-errors');
const withViewer = require('../../db/with-viewer');
const { getViewerId } = require('../../controllers/viewer');

const router = express.Router();
const columns = `display_name, to_char(date_of_birth, 'YYYY-MM-DD') AS birthday,
  gender, pronouns, bio, zodiac_sign, extract(year FROM age(current_date, date_of_birth))::int AS age,
  to_char(current_date - interval '18 years', 'YYYY-MM-DD') AS latest_birthday,
  to_char(current_date, 'YYYY-MM-DD') AS today, updated_at::text AS revision`;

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
  const fields = ['display_name', 'birthday', 'gender', 'pronouns', 'bio', 'revision'];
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
  return {
    name: clean(body.display_name, 'display name', 80),
    dob,
    bio: body.bio?.trim().replace(/\r\n/g, '\n'),
    gender: clean(body.gender, 'gender', 40),
    pronouns:
      body.pronouns == null || body.pronouns === '' ? null : clean(body.pronouns, 'pronouns', 40),
    revision: clean(body.revision, 'profile revision', 80),
  };
}

async function read(db, id, lock = false) {
  const { rows } = await db.query(
    `SELECT ${columns} FROM public.profiles WHERE user_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  if (!rows.length)
    throw createError(404, 'Finish creating your account before setting up a profile.');
  return rows[0];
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
    const { rows } = await db.query(
      `UPDATE public.profiles SET display_name = $2, date_of_birth = $3::date,
         gender = $4, pronouns = $5, bio = NULLIF(COALESCE($6, bio), ''), updated_at = clock_timestamp()
       WHERE user_id = $1 RETURNING ${columns}`,
      [id, input.name, input.dob, input.gender, input.pronouns, input.bio ?? null],
    );
    return rows[0];
  });
  res.json({ profile });
});

module.exports = router;
