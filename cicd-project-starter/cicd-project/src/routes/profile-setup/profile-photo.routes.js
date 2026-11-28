const express = require('express');
const createError = require('http-errors');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const withViewer = require('../../db/with-viewer');
const { getViewerId } = require('../../controllers/viewer');

const router = express.Router();
const types = ['image/jpeg', 'image/png', 'image/webp'];
let storage;

function bucket() {
  if (!storage) {
    const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = process.env;
    if (!url || !key)
      throw createError(503, 'Profile photo storage is not configured.', { expose: true });
    storage = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return storage.storage.from('profile-photos');
}

async function primary(db, id) {
  const { rows } = await db.query(
    'SELECT storage_path FROM public.profile_photos WHERE user_id = $1 AND is_primary',
    [id],
  );
  return rows[0]?.storage_path;
}

async function encode(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length)
    throw createError(400, 'Choose a non-empty photo.');
  try {
    const image = sharp(buffer, { limitInputPixels: 40000000, failOn: 'error' });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format))
      throw createError(415, 'Choose a JPEG, PNG or WebP photo.');
    return await image
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch (error) {
    if (error.status === 415) throw error;
    throw createError(400, 'Could not read this photo. Try a smaller or different image.');
  }
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.locals.viewer = getViewerId(req);
  next();
});

router.get('/primary', async (_req, res) => {
  const id = res.locals.viewer;
  const path = await withViewer(id, (db) => primary(db, id));
  if (!path) return res.json({ photo: null });
  // Signing uses a server credential. Allow only plain object keys under this viewer.
  const [owner, ...parts] = path.split('/');
  if (
    owner !== id ||
    !parts.length ||
    parts.some((p) => !/^[\w.-]+$/.test(p) || p === '.' || p === '..')
  ) {
    throw createError(500, 'Invalid primary photo path.');
  }
  const { data, error } = await bucket().createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw createError(502, 'Could not retrieve photo.');
  res.json({ photo: { url: data.signedUrl } });
});

router.post(
  '/primary',
  (req, _res, next) => {
    next(req.is(types) ? undefined : createError(415, 'Choose a JPEG, PNG or WebP photo.'));
  },
  express.raw({ type: types, limit: '8mb', inflate: false }),
  async (req, res) => {
    const id = res.locals.viewer;
    const image = await encode(req.body);
    const digest = createHash('sha256').update(image).digest('hex');
    const path = `${id}/primary-${digest}.webp`;
    const created = await withViewer(id, async (db) => {
      const profile = await db.query(
        'SELECT user_id FROM public.profiles WHERE user_id = $1 FOR UPDATE',
        [id],
      );
      if (!profile.rowCount) throw createError(404, 'Finish creating your profile first.');
      const current = await primary(db, id);
      if (current === path) return false;
      if (current) throw createError(409, 'A primary photo is already saved. Reload to view it.');
      await db.query(
        'INSERT INTO public.profile_photos (user_id,storage_path,is_primary,sort_order) VALUES ($1,$2,true,0)',
        [id, path],
      );
      // Stable per-user key makes a retry safe if storage succeeds before a DB failure.
      const { error } = await bucket().upload(path, image, {
        contentType: 'image/webp',
        upsert: true,
      });
      if (error) throw createError(502, 'Could not upload photo.');
      return true;
    });
    res.status(created ? 201 : 200).json({ saved: true });
  },
);
module.exports = router;
