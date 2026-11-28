const express = require('express');
const createError = require('http-errors');
const { identify, requireMfa } = require('../../auth/session');
const { validAdultDate } = require('../../auth/validation');
const { getViewerId } = require('../../controllers/viewer');
const withViewer = require('../../db/with-viewer');

const router = express.Router();
router.use(identify, requireMfa);

function profileText(value, label, limit, required = false) {
  if (value == null && !required) return null;
  if (typeof value !== 'string') throw createError(400, `Enter a valid ${label}.`);
  const text = value.trim();
  if ((required && !text) || Array.from(text).length > limit || text.includes('\0')) {
    throw createError(400, `Enter a valid ${label} of up to ${limit} characters.`);
  }
  return text || null;
}

async function readProfile(db, userId) {
  const {
    rows: [profile],
  } = await db.query(
    `SELECT p.display_name, p.bio, p.gender, p.pronouns, p.region_code, p.relationship_goal,
            p.date_of_birth IS NOT NULL AS has_date_of_birth,
            p.onboarding_completed_at IS NOT NULL AS onboarding_complete,
            p.is_discoverable,
            (SELECT status FROM public.face_verifications
              WHERE user_id = p.user_id ORDER BY submitted_at DESC, id DESC LIMIT 1)
              AS verification_status,
            ARRAY(SELECT i.slug FROM public.user_interests ui
              JOIN public.interests i ON i.id = ui.interest_id WHERE ui.user_id = p.user_id
              ORDER BY i.slug) AS interests
       FROM public.profiles p WHERE p.user_id = $1`,
    [userId],
  );
  if (!profile) throw createError(404, 'Your profile is not available yet.');
  return profile;
}

router.get('/me', async (req, res) => {
  const userId = getViewerId(req);
  res.json(
    await withViewer(userId, async (db) => {
      const profile = await readProfile(db, userId);
      const { rows: interestCatalog } = await db.query(
        'SELECT slug, label FROM public.interests ORDER BY label, slug',
      );
      return { profile, interestCatalog };
    }),
  );
});

router.put('/me', async (req, res) => {
  if (!req.is('application/json')) throw createError(415, 'Send an application/json request.');
  const userId = getViewerId(req);
  const body = req.body || {};
  const name = profileText(body.display_name, 'display name', 80, true);
  const bio = profileText(body.bio, 'bio', 2000);
  const gender = profileText(body.gender, 'gender', 40);
  const pronouns = profileText(body.pronouns, 'pronouns', 40);
  const region = profileText(body.region_code, 'region code', 40)?.toUpperCase() || null;
  const goal = profileText(body.relationship_goal, 'relationship goal', 80);
  const birthDate = body.date_of_birth ?? null;
  if (birthDate !== null && !validAdultDate(birthDate)) {
    throw createError(400, 'Enter a valid date of birth. You must be 18 or older.');
  }
  if (
    !Array.isArray(body.interests) ||
    body.interests.some((slug) => typeof slug !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(slug))
  ) {
    throw createError(400, 'Choose interests from the profile list.');
  }
  const slugs = [...new Set(body.interests)];

  const profile = await withViewer(userId, async (db) => {
    const { rows: interests } = await db.query(
      'SELECT id FROM public.interests WHERE slug = ANY($1::text[])',
      [slugs],
    );
    if (interests.length !== slugs.length)
      throw createError(400, 'Choose interests from the profile list.');

    // Updating the profile locks it until the interest changes finish.
    const saved = await db.query(
      `UPDATE public.profiles
          SET display_name = $2, bio = $3, gender = $4, pronouns = $5, region_code = $6,
              relationship_goal = $7, date_of_birth = coalesce(date_of_birth, $8::date),
              onboarding_completed_at = coalesce(onboarding_completed_at, now())
        WHERE user_id = $1 AND coalesce(date_of_birth, $8::date) IS NOT NULL`,
      [userId, name, bio, gender, pronouns, region, goal, birthDate],
    );
    if (!saved.rowCount) {
      await readProfile(db, userId);
      throw createError(409, 'Add your date of birth to finish profile setup.');
    }

    const interestIds = interests.map(({ id }) => id);
    await db.query(
      'DELETE FROM public.user_interests WHERE user_id = $1 AND NOT (interest_id = ANY($2::uuid[]))',
      [userId, interestIds],
    );
    await db.query(
      `INSERT INTO public.user_interests (user_id, interest_id)
       SELECT $1, id FROM unnest($2::uuid[]) AS interest(id) ON CONFLICT DO NOTHING`,
      [userId, interestIds],
    );
    return readProfile(db, userId);
  });
  res.json({ profile });
});

module.exports = router;
