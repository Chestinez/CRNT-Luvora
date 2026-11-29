import { query } from './db.js';
import { modelVersion, models } from '../experiments/hybrid-models.js';

const grouped = (rows, transform = row => row) => {
  const result = new Map();
  for (const row of rows) {
    if (!result.has(row.user_id)) result.set(row.user_id, []);
    result.get(row.user_id).push(transform(row));
  }
  return result;
};

export async function confirmedEvidence() {
  const { rows } = await query('SELECT * FROM onboarding_confirmed_features');
  return grouped(rows);
}

export async function semanticEvidence(model) {
  if (!['bge', 'e5'].includes(model)) return null;
  const { rows } = await query(`SELECT user_id,text_category,text_role,embedding::text FROM user_embeddings
    WHERE text_category LIKE 'onboarding-v3:%' AND embedding_model=$1 AND embedding_version=$2`,
  [models[model].id, modelVersion(model)]);
  return grouped(rows, row => ({ category: row.text_category.split(':').at(-1), role: row.text_role,
    vector: JSON.parse(row.embedding) }));
}
