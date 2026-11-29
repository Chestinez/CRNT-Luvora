const skipFaceVerification =
  process.env.NODE_ENV !== 'production' && process.env.LUVORA_DEV_SKIP_FACE_VERIFICATION === '1';

async function applyFaceVerificationOverride(client) {
  if (skipFaceVerification) {
    await client.query("SELECT set_config('luvora.require_face_verification', 'off', true)");
  }
}

module.exports = { skipFaceVerification, applyFaceVerificationOverride };
