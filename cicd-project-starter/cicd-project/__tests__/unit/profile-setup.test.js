const express = require('express');
const request = require('../helpers/http-request');
const app = require('../../src/app');
jest.mock('../../src/db/with-viewer');
const withViewer = require('../../src/db/with-viewer');

const maya = '11111111-1111-4111-8111-111111111111';
const ethan = '22222222-2222-4222-8222-222222222222';
const initial = { latest_birthday: '2008-11-24', birthday: null, revision: 'original' };
const basics = {
  display_name: ' Maya ',
  birthday: '2008-11-24',
  gender: 'woman',
  pronouns: '',
  revision: 'original',
};
const server = express();
// Demo identity only in this test harness.
server.use((req, _res, next) => {
  if (req.headers.viewer) req.user = { id: req.headers.viewer };
  next();
});
server.use(app);
const read = (viewer) =>
  request(server, 'GET', '/api/profile-setup/me', undefined, viewer ? { viewer } : {});
const save = (body) =>
  request(server, 'PATCH', '/api/profile-setup/me/basics', body, { viewer: maya });
let records;

beforeEach(() => {
  records = new Map([
    [maya, { ...initial, display_name: 'Maya' }],
    [ethan, { ...initial, display_name: 'Ethan' }],
  ]);
  withViewer.mockImplementation((id, run) =>
    run({
      query: async (sql, params) => {
        expect(params[0]).toBe(id);
        const row = records.get(id);
        if (/^UPDATE/.test(sql)) {
          expect(sql).not.toMatch(/is_discoverable|onboarding_completed_at/);
          Object.assign(row, {
            display_name: params[1],
            birthday: params[2],
            gender: params[3],
            pronouns: params[4],
            bio: (params[5] ?? row.bio) || null,
            revision: 'new',
          });
        }
        return { rows: row ? [{ ...row }] : [] };
      },
    }),
  );
});

test('returns only the signed-in profile and disables caching', async () => {
  const res = await read(ethan);
  expect(res.body.profile.display_name).toBe('Ethan');
  expect(res.headers['cache-control']).toBe('no-store');
  expect((await read()).status).toBe(401);
});
test('accepts the exact 18th birthday, saves trimmed fields and preserves the other account', async () => {
  expect((await save(basics)).status).toBe(200);
  expect((await read(maya)).body.profile).toMatchObject({
    display_name: 'Maya',
    birthday: basics.birthday,
    pronouns: null,
  });
  expect((await read(ethan)).body.profile.birthday).toBeNull();
  expect((await save({ ...basics, display_name: 'Stale' })).status).toBe(409);
  expect((await read(maya)).body.profile.display_name).toBe('Maya');
});
test.each([
  { birthday: '2008-11-25' },
  { birthday: '2008-02-30' },
  { birthday: 'invalid' },
  { display_name: ' ' },
  { bio: 'x'.repeat(151) },
  { bio: 123 },
  { gender: ' ' },
  { user_id: ethan },
  { is_discoverable: true },
])('rejects invalid input %j', async (change) => {
  expect((await save({ ...basics, ...change })).status).toBe(400);
  expect(records.get(maya).revision).toBe('original');
});

test('saves a multiline bio, preserves it when omitted, and clears it on request', async () => {
  const bio = 'Coffee walks ☕\nAsk me about my playlist.';
  expect((await save({ ...basics, bio })).body.profile.bio).toBe(bio);
  expect((await save({ ...basics, revision: 'new' })).body.profile.bio).toBe(bio);
  expect((await save({ ...basics, revision: 'new', bio: '' })).body.profile.bio).toBeNull();
});
