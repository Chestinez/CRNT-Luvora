import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { vector } from '@electric-sql/pglite-pgvector';
import { dispatch } from './discovery-dispatch.js';
import { BIO_CATEGORY, BIO_MODEL, BIO_VERSION, bioHash, loadProfileBioTaste, refreshProfileBios } from '../src/repositories/profile-bio.js';

const id = n => 'b1000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [viewer, a, b, other, relevant, underAgePreference, live, stranger] = Array.from({ length: 8 }, (_, i) => id(i + 1));
const bios = ['A fictional viewer.', 'Coffee and slow walks', 'Books and quiet nights', 'Clubbing and loud parties',
  'Reading and cosy cafés', 'Quiet cafés with homemade cake', 'Real profile control', 'Another fictional viewer'];
const quiet = [1, ...Array(383).fill(0)];
const lively = [0, 1, ...Array(382).fill(0)];

test('real PostgreSQL and Express feed exercise bio recording, ranking, reset and fallback', async t => {
  const db = await PGlite.create({ extensions: { pgcrypto, vector } });
  t.after(() => db.close());
  const local = new URL('../database/migrations/', import.meta.url);
  const base = process.env.LUVORA_TEST_MIGRATIONS ? new URL(process.env.LUVORA_TEST_MIGRATIONS) : local;
  const migrations = (await readdir(base)).filter(name => name.endsWith('.sql')).sort();
  for (const name of migrations) await db.exec(await readFile(new URL(name, base), 'utf8'));
  if (!migrations.includes('006_profile_bio_learning.sql')) {
    await db.exec(await readFile(new URL('006_profile_bio_learning.sql', local), 'utf8'));
  }
  const query = async (sql, args) => {
    const result = await db.query(sql, args);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  const key = Symbol.for('luvora.profile-bio.test-db');
  globalThis[key] = { query, pool: { connect: async () => ({ query, release() {} }) } };
  const hook = registerHooks({
    load(url, context, next) {
      if (!url.endsWith('/src/db.js')) return next(url, context);
      return { format: 'module', shortCircuit: true,
        source: "export const {query,pool}=globalThis[Symbol.for('luvora.profile-bio.test-db')];" };
    },
  });
  process.env.NODE_ENV = 'test';
  let app;
  try { ({ app } = await import('../src/app.js')); }
  finally {
    hook.deregister();
    delete globalThis[key];
  }

  for (const [i, person] of [viewer, a, b, other, relevant, underAgePreference, live, stranger].entries()) {
    await query('INSERT INTO users(id,email,is_synthetic,password_hash) VALUES($1,$2,$3,$4)',
      [person, 'bio-' + i + '@test.example', person !== live, person === live ? 'fixture' : null]);
    await query(`INSERT INTO profiles(user_id,display_name,birth_date,gender_identity,region_code,bio,relationship_goal)
      VALUES($1,$2,CASE WHEN $3 THEN (now()-interval '20 years')::date ELSE '1995-01-01'::date END,'nonbinary','SG',$4,'long-term')`,
    [person, 'Fixture ' + i, person === underAgePreference, bios[i]]);
    await query('INSERT INTO partner_preferences(user_id,preferred_age_min) VALUES($1,23)', [person]);
    await query("INSERT INTO user_traits(user_id,trait_key,score) VALUES($1,'sociability',50)", [person]);
  }

  const api = (method, path, options) => dispatch(app, method, path, options);
  const feed = async (who = viewer, mode = 'for-you') => {
    const result = await api('GET', '/api/discover?viewer=' + who + '&mode=' + mode + '&limit=30');
    assert.equal(result.status, 200, JSON.stringify(result.value));
    return result.value;
  };
  const save = (person, eventType = 'profile_saved', key = randomUUID()) =>
    api('POST', '/api/interactions', { body: { viewerId: viewer, targetUserId: person, eventType, idempotencyKey: key } });
  const find = (page, person) => page.items.find(item => item.profile.id === person);
  const matching = (page, person) => find(page, person).scoring;
  const reopen = snapshotId => api('GET', '/api/discover?viewer=' + viewer + '&mode=for-you&snapshot=' + snapshotId);
  const before = await query('SELECT * FROM partner_preferences WHERE user_id=$1', [viewer]);

  await t.test('backfill is repeatable, versioned and limited to fictional self bios', async () => {
    const embed = async items => items.map(item => item.text === bios[3] ? lively : quiet);
    assert.deepEqual(await refreshProfileBios(query, embed), { pending: 7, updated: 7 });
    assert.deepEqual(await refreshProfileBios(query, embed), { pending: 0, updated: 0 });
    const rows = (await query('SELECT user_id,text_role FROM user_embeddings WHERE text_category=$1', [BIO_CATEGORY])).rows;
    assert.ok(rows.every(row => row.text_role === 'self' && row.user_id !== live));
    await query('UPDATE profiles SET bio=$2 WHERE user_id=$1', [a, 'A temporary version']);
    assert.deepEqual(await refreshProfileBios(query, async items => {
      await query('UPDATE profiles SET bio=$2 WHERE user_id=$1', [a, bios[1]]);
      return embed(items);
    }), { pending: 1, updated: 0 });
  });

  await t.test('flag, consent, event boundaries, eligibility, and live feed scoring', async () => {
    delete process.env.LUVORA_PROFILE_BIO_LAB;
    assert.equal((await save(a)).status, 201);
    assert.equal(find(await feed(), relevant).bioLearning, undefined);
    process.env.LUVORA_PROFILE_BIO_LAB = '1';
    assert.equal(find(await feed(), relevant).bioLearning.weight, 0);
    assert.equal((await save(a, 'profile_opened')).status, 201);
    assert.equal(find(await feed(), relevant).bioLearning.evidenceCount, 0);

    const key = randomUUID();
    assert.equal((await save(a, 'profile_saved', key)).status, 201);
    assert.equal((await save(a, 'profile_saved', key)).status, 200);
    assert.equal((await save(a)).status, 201);
    assert.equal(find(await feed(), relevant).bioLearning.evidenceCount, 1);
    assert.equal(find(await feed(), relevant).bioLearning.weight, 0);
    assert.equal((await save(b, 'connection_requested')).status, 201);
    const hybrid = await feed();
    assert.ok(find(hybrid, relevant).bioLearning.weight > 0);
    assert.ok(find(hybrid, relevant).feedRankingScore > find(hybrid, other).feedRankingScore);
    assert.equal(find(hybrid, underAgePreference), undefined);
    assert.equal(find(hybrid, live).bioLearning.weight, 0);
    const compatibility = await feed(viewer, 'compatibility');
    assert.equal(find(compatibility, relevant).bioLearning, undefined);
    assert.deepEqual(matching(hybrid, relevant), matching(compatibility, relevant));
    assert.equal(find(await feed(stranger), relevant).bioLearning.evidenceCount, 0);
    assert.equal(find(await feed(live), relevant).bioLearning, undefined);

    const after = await query('SELECT * FROM partner_preferences WHERE user_id=$1', [viewer]);
    assert.deepEqual(after.rows, before.rows);
    const hashes = (await query('SELECT event_type,target_bio_hash FROM interaction_events WHERE viewer_id=$1', [viewer])).rows;
    assert.equal(hashes.filter(row => row.target_bio_hash === bioHash(bios[1])).length, 2);
    assert.ok(hashes.filter(row => row.event_type === 'profile_opened').every(row => row.target_bio_hash === null));
    await query('UPDATE profiles SET allow_behavioural_personalization=false WHERE user_id=$1', [viewer]);
    assert.equal(find(await feed(), relevant).bioLearning, undefined);
    assert.equal((await reopen(hybrid.snapshotId)).status, 404);
    await query('UPDATE profiles SET allow_behavioural_personalization=true WHERE user_id=$1', [viewer]);
  });

  await t.test('changed bios invalidate old evidence even after re-embedding, and reset clears taste', async () => {
    await query('UPDATE profiles SET bio=$2 WHERE user_id=$1', [b, 'A newly written party bio']);
    const read = () => loadProfileBioTaste(query, viewer, [relevant, b], Date.now());
    assert.equal((await read()).sources.has(b), false);
    await query(`INSERT INTO user_embeddings(user_id,text_category,text_role,embedding_model,embedding_version,embedding,source_text_hash)
      VALUES($1,$2,'desired',$3,$4,$5::vector,$6)`, [b, BIO_CATEGORY, BIO_MODEL, BIO_VERSION, JSON.stringify(lively), bioHash('A newly written party bio')]);
    assert.equal((await read()).sources.has(b), false);
    await refreshProfileBios(query, async items => items.map(() => lively));
    const updated = await read();
    assert.equal(updated.sources.has(b), true);
    assert.equal(updated.taste.evidenceCount, 1);
    assert.equal(find(await feed(), relevant).bioLearning.weight, 0);

    await save(b, 'connection_requested');
    const beforeReset = await feed();
    assert.equal(find(beforeReset, relevant).bioLearning.evidenceCount, 2);
    await query('INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2)', [a, viewer]);
    assert.equal(find(await feed(), relevant).bioLearning.evidenceCount, 1);
    assert.equal((await api('DELETE', '/api/learning/' + viewer)).status, 200);
    assert.equal((await reopen(beforeReset.snapshotId)).status, 404);
    assert.equal(find(await feed(), relevant).bioLearning.evidenceCount, 0);
  });
});

