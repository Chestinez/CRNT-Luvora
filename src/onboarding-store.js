import { pool, query } from './db.js';
import { randomUUID, createHash } from 'node:crypto';
import { topics } from './profile-understanding.js';

export const sections = {
  about: { title: 'About yourself', role: 'self' },
  partner: { title: 'Your ideal partner', role: 'desired' },
  expectations: { title: 'Your relationship expectations', role: 'desired' },
};
export const scope = section => `onboarding-v3:${section}`;
export const textHash = value => createHash('sha256').update(value).digest('hex');
export const failure = (status, message) => Object.assign(new Error(message), { status });

export async function transaction(userId, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize edits and model commits for one owner. No model inference runs in a transaction.
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function invalidateSnapshots(client, owner) {
  await client.query('UPDATE ranking_snapshots SET expires_at=now() WHERE expires_at>now() AND (viewer_id=$1 OR $1=ANY(item_ids))', [owner]);
}

export async function saveDescription(userId, section, content, expected) {
  const category = scope(section);
  return transaction(userId, async client => {
    const { rows: [previous] } = await client.query(
      'SELECT * FROM user_text_profiles WHERE user_id=$1 AND text_category=$2', [userId, category]);
    if ((previous?.onboarding_revision ?? null) !== expected) throw failure(409, 'This section changed. Reload it before saving.');
    if (previous?.content === content) return previous;
    if (previous) {
      await client.query(`UPDATE onboarding_confirmed_features SET needs_review=true,updated_at=now()
        WHERE source_text_id=$1 AND source_kind='review'`, [previous.id]);
      await client.query(`UPDATE onboarding_analysis_jobs SET status='stale',updated_at=now()
        WHERE source_text_id=$1 AND status<>'stale'`, [previous.id]);
      await client.query("DELETE FROM extracted_profile_features WHERE source_text_id=$1 AND review_status='pending'", [previous.id]);
    }
    await client.query('DELETE FROM user_embeddings WHERE user_id=$1 AND text_category LIKE $2', [userId, `${category}:%`]);
    await invalidateSnapshots(client, userId);
    if (!content) {
      if (previous) await client.query('DELETE FROM user_text_profiles WHERE id=$1', [previous.id]);
      return null;
    }
    const revision = randomUUID();
    const { rows: [row] } = await client.query(`INSERT INTO user_text_profiles(user_id,text_category,text_role,content,visibility,onboarding_revision)
      VALUES($1,$2,$3,$4,'private',$5) ON CONFLICT(user_id,text_category,text_role)
      DO UPDATE SET content=EXCLUDED.content,onboarding_revision=EXCLUDED.onboarding_revision RETURNING *`,
    [userId, category, sections[section].role, content, revision]);
    return row;
  });
}

export async function getOnboarding(userId) {
  const [descriptions, suggestions, confirmed, jobs] = await Promise.all([
    query("SELECT id,text_category,content,onboarding_revision FROM user_text_profiles WHERE user_id=$1 AND onboarding_revision IS NOT NULL", [userId]),
    query(`SELECT e.*,t.text_category FROM extracted_profile_features e JOIN user_text_profiles t ON t.id=e.source_text_id
      WHERE t.user_id=$1 AND e.onboarding_revision=t.onboarding_revision ORDER BY e.id`, [userId]),
    query('SELECT * FROM onboarding_confirmed_features WHERE user_id=$1 ORDER BY role,feature_key', [userId]),
    query(`SELECT DISTINCT ON (t.id) j.id,j.status,j.message,t.text_category FROM onboarding_analysis_jobs j
      JOIN user_text_profiles t ON t.id=j.source_text_id WHERE t.user_id=$1 AND j.source_revision=t.onboarding_revision
      ORDER BY t.id,j.created_at DESC,j.id DESC`, [userId]),
  ]);
  return { descriptions: descriptions.rows, suggestions: suggestions.rows, confirmed: confirmed.rows, jobs: jobs.rows };
}

export async function storeConfirmed(client, userId, item, source) {
  const { rows: [row] } = await client.query(`INSERT INTO onboarding_confirmed_features
    (user_id,feature_key,category,role,value,strength,condition_text,source_kind,source_text_id,source_revision,source_text_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT(user_id,feature_key,role) DO UPDATE SET
      value=EXCLUDED.value,strength=EXCLUDED.strength,condition_text=EXCLUDED.condition_text,
      source_kind=EXCLUDED.source_kind,source_text_id=EXCLUDED.source_text_id,source_revision=EXCLUDED.source_revision,
      source_text_hash=EXCLUDED.source_text_hash,needs_review=false,updated_at=now()
    WHERE EXCLUDED.source_kind='manual' OR onboarding_confirmed_features.source_kind='review'
    RETURNING *`, [userId, item.featureKey, topics[item.featureKey].category, item.role, item.value, item.strength,
    item.condition ?? null, source ? 'review' : 'manual', source?.id ?? null, source?.onboarding_revision ?? null,
    source ? textHash(source.content) : null]);
  if (!row) throw failure(409, 'An explicit preference already exists. Edit it directly in Confirmed preferences.');
  await invalidateSnapshots(client, userId);
  return row;
}
