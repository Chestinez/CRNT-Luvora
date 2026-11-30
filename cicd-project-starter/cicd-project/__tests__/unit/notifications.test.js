jest.mock('../../src/db/with-viewer', () => jest.fn());
jest.mock('../../src/auth/supabase', () => ({ request: jest.fn() }));
const express = require('express');
const request = require('supertest');
const withViewer = require('../../src/db/with-viewer');
const supabase = require('../../src/auth/supabase');
const productionApp = require('../../src/app');
const router = require('../../src/routes/notifications/notifications.routes');
const viewer = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
function app(identity = viewer) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (identity) req.user = { id: identity };
    next();
  });
  app.use('/api/notifications', router);
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}
beforeEach(() => jest.resetAllMocks());
test('the mounted API verifies the session and checks origin for read updates', async () => {
  await request(productionApp).get('/api/notifications').expect(401);
  await request(productionApp)
    .patch('/api/notifications/read')
    .set('Sec-Fetch-Site', 'cross-site')
    .set('Cookie', 'luvora_access=test-token')
    .send({ ids: [id] })
    .expect(403);
  expect(supabase.request).not.toHaveBeenCalled();

  supabase.request.mockResolvedValue({ id: viewer });
  withViewer.mockResolvedValue({ notifications: [], unread: 0 });
  await request(productionApp)
    .get('/api/notifications')
    .set('Cookie', 'luvora_access=test-token')
    .expect('Cache-Control', 'no-store')
    .expect(200, { notifications: [], unread: 0 });
  expect(supabase.request).toHaveBeenCalledWith('/auth/v1/user', { token: 'test-token' });
  expect(withViewer).toHaveBeenCalledWith(viewer, expect.any(Function));
});
test('requires server-authenticated identity for reads and updates', async () => {
  await request(app(null)).get('/api/notifications').expect(401);
  await request(app(null))
    .patch('/api/notifications/read')
    .send({ ids: [id] })
    .expect(401);
  expect(withViewer).not.toHaveBeenCalled();
});
test('loads only the trusted recipient and returns an unread total', async () => {
  const query = jest
    .fn()
    .mockResolvedValueOnce({
      rows: [
        {
          id,
          kind: 'message',
          sender_name: 'Maya',
          message_preview: 'Hey, how are you?',
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [{ unread: 1 }] });
  withViewer.mockImplementation((identity, run) => run({ query }));
  const result = await request(app()).get(`/api/notifications?user_id=${id}`).expect(200);
  expect(result.body.unread).toBe(1);
  expect(result.body.notifications[0].message_preview).toBe('Hey, how are you?');
  expect(query.mock.calls[0][0]).toContain("n.event_key = 'message:' || m.id::text");
  expect(query.mock.calls[0][0]).toContain('m.conversation_id = n.entity_id');
  expect(result.headers['cache-control']).toBe('no-store');
  expect(withViewer.mock.calls[0][0]).toBe(viewer);
  expect(query.mock.calls[0][1]).toEqual([viewer]);
});
test('marking read cannot change another recipient records', async () => {
  const query = jest.fn().mockResolvedValue({ rows: [] });
  withViewer.mockImplementation((identity, run) => run({ query }));
  await request(app())
    .patch('/api/notifications/read')
    .send({ ids: [id], user_id: id })
    .expect(204);
  expect(query.mock.calls[0][0]).toContain('WHERE user_id = $1');
  expect(query.mock.calls[0][1]).toEqual([viewer, [id]]);
});
test('rejects invalid or oversized read batches', async () => {
  for (const ids of [[], ['bad'], Array(101).fill(id), 'all']) {
    await request(app()).patch('/api/notifications/read').send({ ids }).expect(400);
  }
  expect(withViewer).not.toHaveBeenCalled();
});
test('gives setup guidance when migration has not been applied', async () => {
  withViewer.mockRejectedValue(Object.assign(new Error('missing table'), { code: '42P01' }));
  const result = await request(app()).get('/api/notifications').expect(503);
  expect(result.body.error).toContain('migration');
});
