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
  process.env.SUPABASE_URL = 'https://example.test';
  process.env.SUPABASE_SECRET_KEY = 'test-only';
});
test('converts a real PNG to WebP, serves only the owner and handles retries', async () => {
  const bytes = await pixel('red');
  expect((await send(bytes)).status).toBe(201);
  const [path, converted] = upload.mock.calls[0];
  expect(path.startsWith(maya + '/')).toBe(true);
  expect((await sharp(converted).metadata()).format).toBe('webp');
  expect((await read(ethan)).body.photo).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect((await read(maya)).body.photo.url).toContain('test-photo');
  expect((await send(bytes)).status).toBe(200);
  expect((await send(await pixel('blue'))).status).toBe(409);
  expect(upload).toHaveBeenCalledTimes(1);
});
test('rejects unauthenticated, oversized, unsupported and corrupt uploads', async () => {
  expect((await request(server, 'GET', url)).status).toBe(401);
  expect((await send(Buffer.alloc(8 * 1024 * 1024 + 1))).status).toBe(413);
  expect((await send(Buffer.from('text'), 'text/plain')).status).toBe(415);
  expect((await send(Buffer.from('wrong'))).status).toBe(400);
  expect(upload).not.toHaveBeenCalled();
});
test('storage failure leaves the assessment owner without a saved photo', async () => {
  upload.mockResolvedValueOnce({ error: { message: 'test failure' } });
  expect((await send(await pixel('red'))).status).toBe(502);
  expect((await read(maya)).body.photo).toBeNull();
});
