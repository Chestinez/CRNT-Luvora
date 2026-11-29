import { readFile } from 'node:fs/promises';
import { pool } from '../src/db.js';
import { cards, fixtureHash } from './hybrid-dataset.js';
import { hash } from './models.js';
import { models, modelVersion } from './hybrid-models.js';

const results = {};
for (const key of Object.keys(models)) {
  const result = JSON.parse(await readFile(new URL(`./results/HYBRID_V2_${key}.json`, import.meta.url), 'utf8'));
  if (result.fixtureHash !== fixtureHash || result.version !== modelVersion(key)) throw new Error(`Stale result for ${key}`);
  results[key] = result.results;
}
const suggestions = new Map(results.qwen.map(item => [item.id, item.suggestion]));
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const accounts = (await client.query(`SELECT id FROM users WHERE is_synthetic
      AND email ~ '^demo[0-9]+@luvora[.]example$' ORDER BY email LIMIT 4`)).rows;
    if (accounts.length !== 4) throw new Error('Seed the demo accounts first');
    for (const card of cards) {
      const category = `hybrid-v2:${card.id}:${card.category}`;
      const placements = [[0, card.desired], [1, card.yes], [2, card.no], [3, card.partial], [3, card.reject]];
      for (const [index, section] of placements) {
        const userId = accounts[index].id, digest = hash(section.text);
        const { rows: [source] } = await client.query(`INSERT INTO user_text_profiles(user_id,text_category,text_role,content)
          VALUES($1,$2,$3,$4) ON CONFLICT(user_id,text_category,text_role)
          DO UPDATE SET content=EXCLUDED.content RETURNING id`, [userId, category, section.role, section.text]);
        const suggestion = suggestions.get(section.id);
        if (suggestion) await client.query(`INSERT INTO extracted_profile_features(source_text_id,subject_role,feature_key,
          proposed_value,proposed_hard,evidence_text,extraction_model,extraction_version,source_text_hash)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
        [source.id, suggestion.role, suggestion.featureKey, suggestion.value, suggestion.hard,
          suggestion.evidence, suggestion.model, suggestion.version, digest]);
        for (const key of ['mini', 'bge', 'e5']) {
          await client.query(`INSERT INTO user_embeddings(user_id,text_category,text_role,embedding_model,embedding_version,embedding,source_text_hash)
            VALUES($1,$2,$3,$4,$5,$6::vector,$7)
            ON CONFLICT(user_id,text_category,text_role,embedding_model,embedding_version) DO UPDATE
            SET embedding=EXCLUDED.embedding, source_text_hash=EXCLUDED.source_text_hash, updated_at=now()
            WHERE user_embeddings.source_text_hash IS DISTINCT FROM EXCLUDED.source_text_hash`,
          [userId, category, section.role, models[key].id, modelVersion(key), JSON.stringify(results[key][section.id]), digest]);
        }
      }
    }
    await client.query('COMMIT');
    console.log('Stored 180 synthetic text sections, pending suggestions and 540 model-isolated vectors.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
