const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const pool = require('../../src/db/pool');

afterAll(() => pool.end());

test('retiring demo profiles previews first and hides only a confirmed fixture', async () => {
  const demo = randomUUID();
  const real = randomUUID();
  const similar = randomUUID();
  const ids = [demo, real, similar];
  await pool.query(
    `INSERT INTO auth.users (id, email) VALUES
       ($1, 'luvora-maya@example.com'), ($2, 'luvora-aisha@example.com'),
       ($3, 'luvora-unknown@example.com')`,
    ids,
  );
  await pool.query('UPDATE public.profiles SET is_discoverable = true WHERE user_id = ANY($1)', [
    ids,
  ]);
  await pool.query(
    `INSERT INTO public.face_verifications (user_id, storage_path, status, provider, submitted_at, reviewed_at)
     VALUES ($1::uuid, ($1::uuid)::text || '/seed.jpg', 'approved', 'luvora_demo_seed', now(), now()),
            ($2::uuid, ($2::uuid)::text || '/seed.jpg', 'approved', 'luvora_demo_seed', now() - interval '1 day', now()),
            ($2::uuid, ($2::uuid)::text || '/verified.jpg', 'approved', 'regular_verification', now(), now()),
            ($3::uuid, ($3::uuid)::text || '/seed.jpg', 'approved', 'luvora_demo_seed', now(), now())`,
    ids,
  );

  const script = await readFile(
    path.resolve(__dirname, '../../scripts/preview-retire-demo-profiles.sql'),
    'utf8',
  );
  const preview = await pool.query(script);
  expect(preview.find(({ command }) => command === 'SELECT').rows).toEqual([
    expect.objectContaining({ user_id: demo, hidden: false }),
  ]);
  const statuses = () =>
    pool.query('SELECT user_id, is_discoverable FROM public.profiles WHERE user_id = ANY($1)', [
      ids,
    ]);
  expect((await statuses()).rows.filter(({ is_discoverable }) => is_discoverable)).toHaveLength(3);

  const applied = await pool.query(script.replace("= 'off';", "= 'on';"));
  expect(applied.find(({ command }) => command === 'SELECT').rows).toEqual([
    expect.objectContaining({ user_id: demo, hidden: true }),
  ]);
  expect((await statuses()).rows).toEqual(
    expect.arrayContaining([
      { user_id: demo, is_discoverable: false },
      { user_id: real, is_discoverable: true },
      { user_id: similar, is_discoverable: true },
    ]),
  );
});
