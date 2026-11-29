const createError = require('http-errors');
const { createClient } = require('@supabase/supabase-js');

let storage;

function bucket() {
  if (!storage) {
    const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = process.env;
    if (!url || !key)
      throw createError(503, 'Profile photo storage is not configured.', { expose: true });
    if (key.startsWith('sb_publishable_')) {
      throw createError(503, 'Profile photo storage requires a server secret key.', {
        expose: true,
      });
    }
    try {
      // The SDK adds its own Storage API path to the project origin.
      storage = createClient(new URL(url).origin, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    } catch (error) {
      throw createError(503, 'Profile photo storage configuration is invalid.', {
        expose: true,
        cause: error,
      });
    }
  }
  return storage.storage.from('profile-photos');
}

function storageFailure(operation, error) {
  const status = Number(error?.status);
  const legacyStatus = Number(error?.statusCode);
  const code = error?.code ?? error?.statusCode;
  let reason = 'upstream';
  let message =
    operation === 'upload'
      ? 'Photo storage could not upload your picture. Try again shortly.'
      : 'Photo storage could not load the preview. Try again shortly.';
  if (code === 'NoSuchBucket' || error?.message === 'Bucket not found') {
    reason = 'bucket';
    message =
      'Profile photo storage is missing the profile-photos bucket. Ask the app administrator to check Storage.';
  } else if (
    [401, 403].includes(status) ||
    [401, 403].includes(legacyStatus) ||
    ['InvalidJWT', 'AccessDenied'].includes(code)
  ) {
    reason = 'credentials';
    message =
      'Profile photo storage was denied access. Ask the app administrator to check the server key and project URL.';
  } else if (code === 'NoSuchKey' || status === 404 || legacyStatus === 404) {
    reason = operation === 'upload' ? 'upload-not-found' : 'missing-preview';
    message =
      operation === 'upload'
        ? 'Photo Storage could not find the upload endpoint. Check the Supabase project URL and the private profile-photos bucket.'
        : 'The saved photo could not be found in storage. Ask the app administrator to check it.';
  }
  console.error(
    'Luvora profile photo storage failed',
    operation,
    reason,
    Number.isInteger(status) ? status : 'unknown',
  );
  return createError(502, message, { expose: true, cause: error });
}

async function requestStorage(operation, run) {
  const photos = bucket();
  let result;
  try {
    result = await run(photos);
  } catch (error) {
    throw storageFailure(operation, error);
  }
  if (result.error) throw storageFailure(operation, result.error);
  return result.data;
}

function isOwnedPhotoPath(ownerId, path) {
  if (typeof path !== 'string') return false;
  const [owner, ...parts] = path.split('/');
  return (
    owner === ownerId &&
    parts.length > 0 &&
    parts.every((part) => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..')
  );
}

module.exports = { requestStorage, storageFailure, isOwnedPhotoPath };
