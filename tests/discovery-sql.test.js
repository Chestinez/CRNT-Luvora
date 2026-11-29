import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { vector } from '@electric-sql/pglite-pgvector';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dispatch } from './discovery-dispatch.js';
import express from 'express';
import { seedDiscovery } from '../scripts/discovery-seed.js';
import { fixtureId, personas } from '../src/discovery/fixtures.js';
import { embeddingSpec } from '../src/discovery/index.js';
import { createDiscoveryRepository, sourceHash } from '../src/discovery/repository.js';
import { createDiscoveryService } from '../src/discovery/service.js';
import { createDiscoveryRouter } from '../src/discovery/routes.js';

test('discovery persistence, privacy, cursor, vector and matching boundaries on isolated PostgreSQL', async t => {
  const db = await PGlite.create({ extensions: { pgcrypto, vector } });
  t.after(() => db.close());
  const migrations = process.env.DISCOVERY_ORIGINAL_MIGRATIONS ?? fileURLToPath(new URL('../database/migrations/', import.meta.url));
  const names = (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort();
  for (const name of names) await db.exec(await readFile(join(migrations, name), 'utf8'));
  if (!names.includes('005_discovery_v1.sql')) {
    await db.exec(await readFile(new URL('../database/migrations/005_discovery_v1.sql', import.meta.url), 'utf8'));
  }
  const query = async (sql, params) => {
    const result = await db.query(sql, params);
    return { rows: result.rows, rowCount: /^\s*SELECT\b/i.test(sql) ? result.rows.length : result.affectedRows };
  };
  const pool = { query, async connect() { return { query, release() {} }; } };
  const repo = createDiscoveryRepository(pool, embeddingSpec);
  const service = createDiscoveryService(repo);
  process.env.LUVORA_DISCOVERY_LAB = '1';
  await seedDiscovery(pool);
  const viewer = personas[4].id, other = personas[0].id;
  const gaming = fixtureId(100), cooking = fixtureId(130), another = fixtureId(131);
  const event = (type, postId, eventId = randomUUID()) => ({ eventId, eventType: type, postId });
  const affinity = async () => (await service.interests(viewer)).topics.cooking;
  const basePreferences = (await query('SELECT * FROM partner_preferences WHERE user_id=$1', [viewer])).rows;
  const performanceSamples = { feedMs: [], interactionMs: [], interestReadMs: [], vectorSearchMs: [], expressFeedMs: [] };
  const timed = async (key, operation) => {
    const start = performance.now();
    const value = await operation();
    performanceSamples[key].push(performance.now() - start);
    return value;
  };

  await t.test('cold feed is diverse, paginates and protects impression ownership', async () => {
    assert.ok(await repo.syntheticViewer(viewer));
    const page = await service.feed(viewer, { limit: '5' });
    assert.equal(new Set(page.items.flatMap(item => item.topics)).size, 5);
    const ranked = await repo.snapshot(viewer, page.requestId);
    await assert.rejects(service.event(viewer, { ...event('IMPRESSION', ranked[5].id), requestId: page.requestId,
      position: 6 }), { status: 404 });
    const next = await service.feed(viewer, { cursor: page.nextCursor, limit: '5' });
    assert.ok(next.items.every(item => !page.items.some(prior => prior.id === item.id)));
    await assert.rejects(service.feed(other, { cursor: page.nextCursor }), { status: 404 });
    const [item] = page.items;
    const exposure = { ...event('IMPRESSION', item.id), requestId: page.requestId, position: item.position };
    assert.equal((await service.event(viewer, exposure)).recorded, true);
    assert.equal((await service.event(viewer, { ...exposure, eventId: randomUUID() })).recorded, false);
    await assert.rejects(service.event(other, exposure), { status: 404 });
    assert.deepEqual((await service.interests(viewer)).topics, {});
  });
  await t.test('likes, duplicate delivery, undo, saves, explicit controls and negative feedback persist', async () => {
    const like = event('LIKE', cooking);
    assert.equal((await service.event(viewer, like)).recorded, true);
    assert.equal((await service.event(viewer, like)).recorded, false);
    await assert.rejects(service.event(viewer, { ...like, postId: another }), { status: 409 });
    await service.event(viewer, event('LIKE', cooking));
    await service.event(viewer, event('LIKE', another));
    assert.equal((await affinity()).positive, 2);
    await service.event(viewer, event('UNLIKE', cooking));
    assert.equal((await affinity()).positive, 1);
    await service.event(viewer, event('NOT_INTERESTED', cooking));
    assert.ok((await affinity()).affinity < 0);
    await service.event(viewer, event('SAVE', gaming));
    await service.event(viewer, { eventId: randomUUID(), eventType: 'FOLLOW_TOPIC', topic: 'outdoors' });
    assert.deepEqual((await service.interests(viewer)).followed, ['outdoors']);
    await service.event(viewer, { eventId: randomUUID(), eventType: 'LESS_TOPIC', topic: 'gaming' });
    assert.deepEqual((await service.interests(viewer)).muted, ['gaming']);
    assert.equal((await service.interests(other)).topics.cooking, undefined);
    const rebuilt = createDiscoveryService(createDiscoveryRepository(pool, embeddingSpec));
    const page = await rebuilt.feed(viewer, { limit: '30' });
    const second = await rebuilt.feed(viewer, { cursor: page.nextCursor, limit: '30' });
    assert.equal([...page.items, ...second.items].find(item => item.id === gaming).saved, true);
    await service.update(viewer, { reset: true });
    assert.deepEqual((await service.interests(viewer)).topics, {});
    assert.deepEqual((await service.interests(viewer)).followed, ['outdoors']);
    assert.deepEqual((await query('SELECT * FROM partner_preferences WHERE user_id=$1', [viewer])).rows, basePreferences);
    assert.equal((await query('SELECT count(*)::int AS n FROM interaction_events')).rows[0].n, 0);
    const { rows: [profile] } = await query('SELECT is_discoverable FROM profiles WHERE user_id=$1', [viewer]);
    assert.equal(profile.is_discoverable, false);
  });
  await t.test('publication, blocks and withdrawn consent invalidate existing candidates', async () => {
    const before = await service.feed(viewer, { limit: '1' });
    await service.event(viewer, event('HIDE', before.items[0].id));
    assert.ok(!(await service.feed(viewer, { limit: '30' })).items.some(item => item.id === before.items[0].id));
    await query("UPDATE posts SET visibility='private' WHERE id=$1", [cooking]);
    await query("UPDATE posts SET publication_status='draft' WHERE id=$1", [another]);
    await query("UPDATE post_participant_approvals SET approval_status='declined' WHERE post_id=$1 AND user_id=$2",
      [gaming, fixtureId(25)]);
    for (const id of [cooking, another, gaming]) await assert.rejects(service.event(viewer, event('OPEN', id)), { status: 404 });
    await query('INSERT INTO blocks VALUES($1,$2)', [fixtureId(21), viewer]);
    assert.ok(!(await repo.posts(viewer)).some(post => post.authorId === fixtureId(21)));
  });
  await t.test('real pgvector SQL distance and source revision invalidation', async () => {
    const target = fixtureId(151);
    const [post] = await repo.posts(viewer, { target });
    const value = [1, ...Array(383).fill(0)];
    await query('INSERT INTO discovery_post_embeddings VALUES($1,$2,$3,$4,$5)',
      [target, embeddingSpec.model, embeddingSpec.version, sourceHash(post.title, post.body), JSON.stringify(value)]);
    assert.deepEqual(await repo.nearest(viewer, value, 3), [{ id: target, distance: 0 }]);
    assert.equal((await repo.posts(viewer, { target }))[0].vector.length, 384);
    for (let i = 0; i < 20; i++) {
      await timed('vectorSearchMs', () => repo.nearest(viewer, value, 10));
      await timed('feedMs', () => service.feed(viewer, { algorithm: 'P4' }));
      await timed('interactionMs', () => service.event(viewer, event(i % 2 ? 'LIKE' : 'UNLIKE', target)));
      await timed('interestReadMs', () => service.interests(viewer));
    }
    await query("UPDATE posts SET body='Edited after vector generation' WHERE id=$1", [target]);
    assert.deepEqual(await repo.nearest(viewer, value, 3), []);
    assert.equal((await repo.posts(viewer, { target }))[0].vector, undefined);
    await service.update(viewer, { enabled: false });
    const disabled = await service.feed(viewer);
    assert.equal(disabled.model, 'P0');
    assert.ok(disabled.items.every(item => item.components.affinity === 0 && item.components.repeat === 0));
  });
  await t.test('Express enforces signed sessions and returns actionable errors', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/discovery', createDiscoveryRouter({ express, repository: repo, service, personas }));
    const route = (method, path, options) => dispatch(app, method, '/api/discovery' + path, options);
    assert.equal((await route('GET', '/feed')).status, 401);
    assert.equal((await route('POST', '/session', { body: { persona: 'new' }, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    const session = await route('POST', '/session', { body: { persona: 'new' } });
    assert.equal(session.status, 200);
    const header = [session.headers['set-cookie']].flat()[0];
    const cookie = header.split(';')[0];
    assert.match(header, /HttpOnly; SameSite=Strict/);
    assert.equal((await route('GET', '/feed', { cookie: cookie + 'a' })).status, 401);
    assert.equal((await route('POST', '/interactions', { cookie, body: { ...event('LIKE', gaming), userId: other } })).status, 400);
    for (let i = 0; i < 20; i++) {
      const response = await timed('expressFeedMs', () => route('GET', '/feed', { cookie }));
      assert.equal(response.status, 200);
      assert.equal(response.value.items.length, 10);
    }
    await query('ALTER TABLE discovery_settings RENAME TO discovery_settings_unavailable');
    const unavailable = await route('GET', '/feed', { cookie });
    assert.deepEqual({ status: unavailable.status, error: unavailable.value.error },
      { status: 503, error: 'Discovery storage is temporarily unavailable.' });
  });
  const summary = Object.fromEntries(Object.entries(performanceSamples).filter(([, items]) => items.length)
    .map(([key, items]) => {
      items.sort((a, b) => a - b);
      return [key, { n: items.length, p50: items[Math.ceil(items.length * 0.5) - 1], p95: items[Math.ceil(items.length * 0.95) - 1] }];
    }));
  console.log('DISCOVERY_SQL_TIMINGS ' + JSON.stringify(summary));
});
