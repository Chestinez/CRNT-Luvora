import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createIsolatedDatabase } from '../isolated-db.js';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFile } from 'node:fs/promises';

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const prefix = '/api/onboarding';
const isolated = await createIsolatedDatabase();
Object.assign(process.env, { NODE_ENV: 'test', LUVORA_ONBOARDING_DEMO: '1', LUVORA_ISOLATED_SQL: '1', DATABASE_URL: isolated.url });
const { app } = await import('../../src/app.js');
const { pool, query } = await import('../../src/db.js');
const { semanticEvidence } = await import('../../src/onboarding-evidence.js');
const { models, modelVersion } = await import('../../experiments/hybrid-models.js');
test.after(async () => {
  await pool.end();
  await isolated.close();
});
for (const [i, id] of [owner, other].entries()) await query('INSERT INTO users(id,email) VALUES($1,$2)', [id, `fixture${i}@e2e.example`]);

test('SQL revisions reject simultaneous stale edits and scope descriptions to the owner', async () => {
  const account = request.agent(app), stranger = request.agent(app);
  await account.post(prefix + '/session').send({ persona: owner }).expect(200);
  await stranger.post(prefix + '/session').send({ persona: other }).expect(200);
  const saved = await account.put(prefix + '/descriptions/about').send({ text: 'I love hiking.', revision: null }).expect(200);
  const revision = saved.body.revision;
  const edits = await Promise.all(['I dislike hiking.', 'I love clubbing.'].map(text =>
    account.put(prefix + '/descriptions/about').send({ text, revision })));
  assert.deepEqual(edits.map(item => item.status).sort(), [200, 409]);
  const snapshot = await stranger.get(prefix + '/state').expect(200);
  assert.equal(snapshot.body.descriptions.length, 0);
});

test('SQL enforces revision isolation for the same embedding model and explicit features outrank review', async () => {
  const account = request.agent(app);
  await account.post(prefix + '/session').send({ persona: owner }).expect(200);
  await account.put(prefix + '/preferences').send({ featureKey: 'clubbing', role: 'self', value: 'no', strength: 'ordinary' }).expect(200);
  const saved = await account.put(prefix + '/descriptions/expectations').send({ text: 'I love clubbing.', revision: null }).expect(200);
  const { rows: [suggestion] } = await query(`INSERT INTO extracted_profile_features
    (source_text_id,subject_role,feature_key,proposed_value,evidence_text,extraction_model,extraction_version,source_text_hash,onboarding_revision)
    VALUES($1,'self','clubbing','yes','I love clubbing.','fixture','1','fixture',$2) RETURNING id`, [saved.body.id, saved.body.revision]);
  await account.patch(prefix + '/suggestions/' + suggestion.id).send({ action: 'accepted' }).expect(409);
  const current = await account.get(prefix + '/state').expect(200);
  assert.equal(current.body.confirmed[0].value, 'no');
  assert.equal(current.body.suggestions.find(item => item.id === suggestion.id).review_status, 'pending');
  const v = Array(384).fill(0);
  v[0] = 1;
  for (const version of ['old', modelVersion('bge')]) await query(`INSERT INTO user_embeddings
    (user_id,text_category,text_role,embedding_model,embedding_version,embedding,source_text_hash)
    VALUES($1,'onboarding-v3:expectations:lifestyle','self',$2,$3,$4::vector,'fixture')`,
  [owner, models.bge.id, version, JSON.stringify(v)]);
  const valid = await semanticEvidence('bge');
  assert.equal(valid.get(owner).length, 1);
  const { rows: [metric] } = await query('SELECT 1 - ($1::vector <=> $1::vector) AS cosine', [JSON.stringify(v)]);
  assert.equal(metric.cosine, 1);
});

test('migration 004 preserves existing V2 descriptions, pending suggestions and vectors', async () => {
  const db = await PGlite.create({ extensions: { vector, pgcrypto } });
  const migration = name => readFile(new URL('../../database/migrations/' + name, import.meta.url), 'utf8');
  try {
    for (const name of ['001_initial.sql','002_post_approval_time.sql','003_hybrid_extracted_features.sql']) await db.exec(await migration(name));
    await db.query("INSERT INTO users(id,email) VALUES($1,'legacy@example.test')", [owner]);
    const { rows: [text] } = await db.query(`INSERT INTO user_text_profiles(user_id,text_category,text_role,content)
      VALUES($1,'hybrid-v2:legacy','self','I love hiking.') RETURNING id`, [owner]);
    await db.query(`INSERT INTO extracted_profile_features(source_text_id,subject_role,feature_key,proposed_value,evidence_text,extraction_model,extraction_version,source_text_hash)
      VALUES($1,'self','hiking','yes','I love hiking.','legacy','1','old-hash')`, [text.id]);
    const v = Array(384).fill(0);
    v[0] = 1;
    await db.query(`INSERT INTO user_embeddings(user_id,text_category,text_role,embedding_model,embedding_version,embedding,source_text_hash)
      VALUES($1,'hybrid-v2:legacy','self','legacy','1',$2::vector,'old-hash')`, [owner, JSON.stringify(v)]);
    await db.exec(await migration('004_onboarding_v3.sql'));
    const { rows: [old] } = await db.query(`SELECT t.content,t.onboarding_revision,e.review_status,v.embedding::text AS vector
      FROM user_text_profiles t JOIN extracted_profile_features e ON e.source_text_id=t.id JOIN user_embeddings v ON v.user_id=t.user_id
      WHERE t.id=$1`, [text.id]);
    assert.equal(old.content, 'I love hiking.');
    assert.equal(old.onboarding_revision, null);
    assert.equal(old.review_status, 'pending');
    assert.deepEqual(JSON.parse(old.vector), v);
  } finally { await db.close(); }
});
