import { createIsolatedDatabase } from '../isolated-db.js';
import { performance } from 'node:perf_hooks';
import express from 'express';

const isolated = await createIsolatedDatabase();
process.env.NODE_ENV = 'test';
process.env.LUVORA_ONBOARDING_DEMO = '1';
process.env.LUVORA_ISOLATED_SQL = '1';
process.env.DATABASE_URL = isolated.url;
const { app } = await import('../../src/app.js');
const server = express();
const { query } = await import('../../src/db.js');
const { configureTestProviders } = await import('../../src/onboarding-jobs.js');
const { ruleSuggestions, evidenceCandidates } = await import('../../src/profile-understanding.js');
const { models, modelVersion } = await import('../../experiments/hybrid-models.js');
const people = {
  Alex: '00000000-0000-4000-8000-000000000001',
  Jamie: '00000000-0000-4000-8000-000000000002',
  Riley: '00000000-0000-4000-8000-000000000003',
  Junior: '00000000-0000-4000-8000-000000000004',
};
for (const [name, id] of Object.entries(people)) {
  await query('INSERT INTO users(id,email) VALUES($1,$2)', [id, `${name.toLowerCase()}@e2e.example`]);
  await query(`INSERT INTO profiles(user_id,display_name,birth_date,gender_identity,region_code,relationship_goal)
    VALUES($1,$2,$3,'nonbinary','SG','long-term')`, [id, name, name === 'Junior' ? '2012-01-01' : '1996-01-01']);
  await query("INSERT INTO partner_preferences(user_id,preferred_relationship_goals) VALUES($1,ARRAY['long-term'])", [id]);
}
const paused = new Set();
const timings = [];
if (process.env.E2E_REAL !== '1') {
  configureTestProviders({
    async analyze(text, role) {
      if (text.includes('[unavailable]')) throw new Error('Fixture unavailable');
      if (text.includes('[malformed]')) return { suggestions: [{ featureKey: 'hiking', value: 'invalid' }] };
      if (text.includes('[slow]')) await new Promise(resolve => paused.add(resolve));
      const suggestions = text.includes('[missed]') ? [] : ruleSuggestions(text, role).map(item =>
        item.featureKey === 'clubbing' && text.includes('hate clubbing') ? { ...item, value: 'yes' } : item);
      return { suggestions, model: 'deterministic-e2e-fixture', version: 'v1' };
    },
    async embed(text, role) {
      const vector = Array(384).fill(0);
      vector[0] = 1;
      return ['bge', 'e5'].flatMap(key => [...new Set(evidenceCandidates(text, role).map(item => item.category))].map(category =>
        ({ category, role, model: models[key].id, version: modelVersion(key), vector })));
    },
  });
}
server.use((req, res, next) => {
  const start = performance.now();
  const path = req.path;
  if (path.startsWith('/api/onboarding') || path === '/api/discover') res.once('finish', () =>
    timings.push({ path: path.replace(/\/(?:[a-f0-9-]{20,}|\d+)$/iu, '/:id'), method: req.method,
      ...(path.includes('/suggestions/') && ['accepted','corrected','rejected','misunderstood'].includes(req.body?.action)
        ? { action: req.body.action } : {}),
      status: res.statusCode, ms: performance.now() - start }));
  next();
});
server.get('/__fixture/timings', (_req, res) => res.json(timings));
server.get('/__fixture/vector-count', async (_req, res) => {
  res.json((await query("SELECT embedding_model,count(*)::int FROM user_embeddings WHERE text_category LIKE 'onboarding-v3:%' GROUP BY embedding_model")).rows);
});
server.post('/__fixture/release', (_req, res) => {
  for (const release of paused) release();
  paused.clear();
  res.sendStatus(204);
});
server.post('/__fixture/reset', async (_req, res) => {
  await query('DELETE FROM onboarding_confirmed_features');
  await query('DELETE FROM user_text_profiles');
  await query('DELETE FROM user_embeddings');
  await query('DELETE FROM ranking_snapshots');
  await query('UPDATE partner_preferences SET preferred_age_min=18,preferred_age_max=80,hard_age=true');
  for (const release of paused) release();
  paused.clear();
  for (const [name, value] of [['Jamie','no'], ['Riley','yes']]) {
    await query(`INSERT INTO onboarding_confirmed_features(user_id,feature_key,category,role,value,strength,source_kind)
      VALUES($1,'clubbing','lifestyle','self',$2,'ordinary','manual')`, [people[name], value]);
  }
  res.sendStatus(204);
});
const port = Number(process.env.E2E_PORT ?? 3187);
server.use(app);
server.listen(port, '127.0.0.1', () => console.log(`Onboarding test server on ${port}, isolated PostgreSQL WASM with pgvector`));
