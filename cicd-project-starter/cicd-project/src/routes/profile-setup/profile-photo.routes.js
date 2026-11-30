const express = require('express');
const createError = require('http-errors');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const withViewer = require('../../db/with-viewer');
const { getViewerId } = require('../../controllers/viewer');
const {
  requestStorage,
  storageFailure,
  isOwnedPhotoPath,
} = require('../../services/profile-photo-storage');

const router = express.Router();
const types = ['image/jpeg', 'image/png', 'image/webp'];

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
  if (!isOwnedPhotoPath(id, path)) {
    throw createError(500, 'Invalid primary photo path.');
  }
  const data = await requestStorage('preview', (photos) => photos.createSignedUrl(path, 300));
  if (!data?.signedUrl) throw storageFailure('preview');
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
      // Stable per-user key makes a retry safe if storage succeeds before a DB failure.
      await requestStorage('upload', (photos) =>
        photos.upload(path, image, {
          contentType: 'image/webp',
          upsert: true,
        }),
      );
      if (current) {
        await db.query(
          'UPDATE public.profile_photos SET is_primary = false WHERE user_id = $1 AND is_primary',
          [id],
        );
      }
      await db.query(
        `INSERT INTO public.profile_photos (user_id,storage_path,is_primary,sort_order)
         VALUES ($1,$2,true,0)
         ON CONFLICT (user_id,storage_path)
         DO UPDATE SET is_primary = true, sort_order = 0`,
        [id, path],
      );
      return !current;
    });
    res.status(created ? 201 : 200).json({ saved: true });
  },
);
module.exports = router;
