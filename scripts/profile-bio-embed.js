import { pool, query } from '../src/db.js';
import { embedHybrid, loadHybridModel } from '../experiments/hybrid-models.js';
import { bioLabEnabled, refreshProfileBios } from '../src/repositories/profile-bio.js';

let engine;
try {
  if (!bioLabEnabled()) throw new Error('Set LUVORA_PROFILE_BIO_LAB=1 in a local or test environment.');
  const result = await refreshProfileBios(query, async items => {
    engine ??= await loadHybridModel('bge');
    return embedHybrid(engine, 'bge', items);
  });
  console.log(JSON.stringify({ ...result, loadMs: engine?.loadMs ?? null }));
} finally {
  await engine?.close();
  await pool.end();
}

