import express from 'express';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createIsolatedDatabase } from '../isolated-db.js';
import { fixtureId, personas } from '../../src/discovery/fixtures.js';
import { embeddingSpec } from '../../src/discovery/index.js';
import { createDiscoveryRepository, sourceHash } from '../../src/discovery/repository.js';

const isolated = await createIsolatedDatabase();
process.env.NODE_ENV = 'test';
process.env.LUVORA_DISCOVERY_LAB = '1';
process.env.LUVORA_ISOLATED_SQL = '1';
process.env.DATABASE_URL = isolated.url;
if (!(await isolated.db.query("SELECT 1 FROM information_schema.tables WHERE table_name='discovery_events'")).rows.length) {
  await isolated.db.exec(await readFile(new URL('../../database/migrations/005_discovery_v1.sql', import.meta.url), 'utf8'));
}
const { pool, query } = await import('../../src/db.js');
const { seedDiscovery } = await import('../../scripts/discovery-seed.js');
const { app } = await import('../../src/app.js');
await seedDiscovery(pool);
const server = express();
const repository = createDiscoveryRepository(pool, embeddingSpec);
const { model, version } = embeddingSpec;
const vector = [1, ...Array(383).fill(0)];
const target = fixtureId(100);
const { rows: [post] } = await query('SELECT title,body FROM posts WHERE id=$1', [target]);
await query('INSERT INTO discovery_post_embeddings VALUES($1,$2,$3,$4,$5)',
  [target, model, version, sourceHash(post.title, post.body), JSON.stringify(vector)]);
for (const [index, visibility, publication] of [[600, 'private', 'published'], [601, 'public', 'draft']]) {
  await query(`INSERT INTO posts(id,author_id,post_type,title,body,visibility,publication_status,published_at)
    VALUES($1,$2,'relationship','Excluded fixture','Private details',$3,$4,now())`,
  [fixtureId(index), fixtureId(20), visibility, publication]);
}
server.get('/__discovery/sql', async (_req, res) => {
  const viewer = personas.find(({ key }) => key === 'new').id;
  const { rows: [preferences] } = await query('SELECT preferred_age_min,hard_age FROM partner_preferences WHERE user_id=$1', [viewer]);
  const { rows } = await query('SELECT event_type,count(*)::int AS count FROM discovery_events WHERE viewer_id=$1 GROUP BY event_type', [viewer]);
  res.json({ preferences, events: Object.fromEntries(rows.map(row => [row.event_type, row.count])),
    nearest: await repository.nearest(viewer, vector, 3) });
});
server.get('/__discovery/edit', async (_req, res) => {
  await query("UPDATE posts SET body='Edited after vector generation' WHERE id=$1", [target]);
  res.sendStatus(204);
});
server.get('/__discovery/block', async (_req, res) => {
  await query('INSERT INTO blocks VALUES($1,$2)', [personas.find(({ key }) => key === 'new').id, fixtureId(20)]);
  res.sendStatus(204);
});
server.get('/__discovery/fail', async (_req, res) => {
  await query('ALTER TABLE discovery_settings RENAME TO discovery_settings_unavailable');
  res.sendStatus(204);
});
server.get('/__discovery/recover', async (_req, res) => {
  await query('ALTER TABLE discovery_settings_unavailable RENAME TO discovery_settings');
  res.sendStatus(204);
});
server.use(express.static(fileURLToPath(new URL('../../public/', import.meta.url))));
server.use(app);
server.listen(Number(process.env.DISCOVERY_PORT ?? 3191), '127.0.0.1', () => console.log('Discovery lab test server with isolated PostgreSQL and pgvector'));
