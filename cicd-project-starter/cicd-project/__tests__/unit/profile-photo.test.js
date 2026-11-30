const express = require('express');
const sharp = require('sharp');
const request = require('../helpers/http-request');
jest.mock('../../src/db/with-viewer');
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
const withViewer = require('../../src/db/with-viewer');
const { createClient } = require('@supabase/supabase-js');
const app = require('../../src/app');
const server = express();
const maya = '11111111-1111-4111-8111-111111111111';
const ethan = '22222222-2222-4222-8222-222222222222';
const url = '/api/profile-setup/me/photos/primary';
server.use((req, _res, next) => {
  if (req.headers.viewer) req.user = { id: req.headers.viewer };
  next();
});
server.use(app);
const upload = jest.fn();
const sign = jest.fn();
let rows;
const pixel = (color) =>
  sharp({ create: { width: 4, height: 4, channels: 3, background: color } })
    .png()
    .toBuffer();
const send = (bytes, type = 'image/png') =>
  request(server, 'POST', url, bytes, { viewer: maya, 'content-type': type });
const read = (id) => request(server, 'GET', url, undefined, { viewer: id });

beforeEach(() => {
  rows = new Map();
  upload.mockReset().mockResolvedValue({ error: null });
  sign.mockReset().mockResolvedValue({ data: { signedUrl: 'https://example.test/test-photo' } });
  createClient.mockReturnValue({ storage: { from: () => ({ upload, createSignedUrl: sign }) } });
  withViewer.mockImplementation(async (id, run) => {
    const tx = new Map(rows);
    const value = await run({
      query: async (sql, args) => {
        expect(args[0]).toBe(id);
        if (sql.includes('FOR UPDATE')) return { rowCount: 1 };
        if (sql.includes('SELECT storage_path'))
          return { rows: tx.has(id) ? [{ storage_path: tx.get(id) }] : [] };
        if (sql.includes('UPDATE public.profile_photos')) {
          tx.delete(id);
          return { rowCount: 1 };
        }
        if (sql.includes('INSERT INTO')) {
          tx.set(id, args[1]);
          return { rowCount: 1 };
        }
        throw new Error('Unexpected query');
      },
    });
    rows = tx;
    return value;
  });
});
beforeAll(() => {
  process.env.SUPABASE_URL = 'https://example.test/rest/v1/';
  process.env.SUPABASE_SECRET_KEY = 'test-only';
});
test('converts a real PNG to WebP, serves only the owner and handles retries', async () => {
  const bytes = await pixel('red');
  expect((await send(bytes)).status).toBe(201);
  expect(createClient.mock.calls[0][0]).toBe('https://example.test');
  const [path, converted] = upload.mock.calls[0];
  expect(path.startsWith(maya + '/')).toBe(true);
  expect((await sharp(converted).metadata()).format).toBe('webp');
  expect((await read(ethan)).body.photo).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect((await read(maya)).body.photo.url).toContain('test-photo');
  expect((await send(bytes)).status).toBe(200);
  expect((await send(await pixel('blue'))).status).toBe(200);
  expect(rows.get(maya)).not.toBe(path);
  expect(upload).toHaveBeenCalledTimes(2);
});
test('rejects unauthenticated, oversized, unsupported and corrupt uploads', async () => {
  expect((await request(server, 'GET', url)).status).toBe(401);
  expect((await send(Buffer.alloc(8 * 1024 * 1024 + 1))).status).toBe(413);
  expect((await send(Buffer.from('text'), 'text/plain')).status).toBe(415);
  expect((await send(Buffer.from('wrong'))).status).toBe(400);
  expect(upload).not.toHaveBeenCalled();
});
test.each([
  [{ message: 'provider detail' }, 'could not upload'],
  [{ status: 400, message: 'Bucket not found' }, 'missing the profile-photos bucket'],
  [
    { status: 404, code: 'NoSuchBucket', message: 'provider detail' },
    'missing the profile-photos bucket',
  ],
  [{ status: 403, code: 'AccessDenied', message: 'provider detail' }, 'denied access'],
  [{ status: 400, statusCode: '403', message: 'provider detail' }, 'denied access'],
  [{ status: 404, message: 'provider detail' }, 'could not find the upload endpoint'],
  [{ status: 400, statusCode: '404' }, 'could not find the upload endpoint'],
])(
  'describes storage errors safely and rolls back the photo record (%j)',
  async (error, expected) => {
    upload.mockResolvedValueOnce({ error });
    const response = await send(await pixel('red'));
    expect(response.status).toBe(502);
    expect(response.body.error).toContain(expected);
    expect(response.body.error).not.toContain('provider detail');
    expect((await read(maya)).body.photo).toBeNull();
  },
);

test('reports a missing signed preview without removing the saved photo', async () => {
  expect((await send(await pixel('red'))).status).toBe(201);
  sign.mockResolvedValueOnce({ error: { status: 404, code: 'NoSuchKey' } });
  const response = await read(maya);
  expect(response.status).toBe(502);
  expect(response.body.error).toContain('saved photo could not be found');
  expect((await read(maya)).body.photo.url).toContain('test-photo');
});

test('a failed replacement preserves the previously saved photo', async () => {
  expect((await send(await pixel('red'))).status).toBe(201);
  const original = rows.get(maya);
  upload.mockResolvedValueOnce({ error: { status: 503 } });
  expect((await send(await pixel('blue'))).status).toBe(502);
  expect(rows.get(maya)).toBe(original);
  expect((await read(maya)).body.photo.url).toContain('test-photo');
});
