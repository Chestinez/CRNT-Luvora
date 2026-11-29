import { createHash } from 'node:crypto';
import { modelVersion, models } from '../../experiments/hybrid-models.js';
import { buildBioTaste } from '../recommendations/profile-bio-learning.js';

export const BIO_CATEGORY = 'profile-bio-lab:v1';
export const BIO_MODEL = models.bge.id;
export const BIO_VERSION = modelVersion('bge');
export const bioHash = text => createHash('sha256').update(text).digest('hex');
export const bioLabEnabled = () => process.env.NODE_ENV !== 'production' && process.env.LUVORA_PROFILE_BIO_LAB === '1';

export async function loadProfileBioTaste(query, viewerId, candidateIds, now) {
  const { rows } = await query(`
    WITH history AS (
      SELECT target_user_id, target_bio_hash, event_type, min(created_at) AS occurred_at
      FROM interaction_events
      WHERE viewer_id=$1 AND event_context='romantic' AND target_bio_hash IS NOT NULL
        AND event_type IN ('profile_saved','connection_requested') AND created_at<=$6
      GROUP BY target_user_id,target_bio_hash,event_type
    ), sources AS (
      SELECT p.user_id,e.source_text_hash,e.embedding::text AS embedding
      FROM profiles p JOIN users u ON u.id=p.user_id
      JOIN user_embeddings e ON e.user_id=p.user_id
      WHERE u.is_synthetic AND u.account_status='active' AND p.is_discoverable
        AND e.text_category=$3 AND e.text_role='self'
        AND e.embedding_model=$4 AND e.embedding_version=$5
        AND e.source_text_hash=encode(digest(p.bio,'sha256'),'hex')
        AND NOT EXISTS (SELECT 1 FROM blocks b
          WHERE (b.blocker_id=$1 AND b.blocked_id=p.user_id) OR (b.blocked_id=$1 AND b.blocker_id=p.user_id))
        AND (p.user_id=ANY($2::uuid[]) OR EXISTS (SELECT 1 FROM history h WHERE h.target_user_id=p.user_id))
    )
    SELECT s.*, h.target_bio_hash, h.event_type, h.occurred_at
    FROM sources s LEFT JOIN history h ON h.target_user_id=s.user_id AND h.target_bio_hash=s.source_text_hash
  `, [viewerId, candidateIds, BIO_CATEGORY, BIO_MODEL, BIO_VERSION, new Date(now)]);
  const sources = new Map();
  const events = [];
  for (const row of rows) {
    if (!sources.has(row.user_id)) {
      const vector = JSON.parse(row.embedding);
      if (vector.some(value => !Number.isFinite(value)) || !vector.some(Boolean)) continue;
      sources.set(row.user_id, { vector, hash: row.source_text_hash });
    }
    if (row.event_type) events.push({ targetId: row.user_id, sourceHash: row.target_bio_hash, type: row.event_type, at: row.occurred_at });
  }
  return { sources, taste: buildBioTaste(events, sources, now) };
}

export async function refreshProfileBios(query, embed) {
  const { rows } = await query(`
    SELECT p.user_id,p.bio
    FROM profiles p JOIN users u ON u.id=p.user_id
    LEFT JOIN user_embeddings e ON e.user_id=p.user_id AND e.text_category=$1 AND e.text_role='self'
      AND e.embedding_model=$2 AND e.embedding_version=$3
    WHERE u.is_synthetic AND u.account_status='active' AND p.is_discoverable AND btrim(p.bio)<>''
      AND e.source_text_hash IS DISTINCT FROM encode(digest(p.bio,'sha256'),'hex')
    ORDER BY p.user_id
  `, [BIO_CATEGORY, BIO_MODEL, BIO_VERSION]);
  let updated = 0;
  for (let offset = 0; offset < rows.length; offset += 12) {
    const batch = rows.slice(offset, offset + 12);
    const vectors = await embed(batch.map(row => ({ role: 'self', text: row.bio })));
    if (vectors.length !== batch.length) throw new Error('Embedding count differs from the profile batch');
    for (const [i, row] of batch.entries()) {
      const hash = bioHash(row.bio);
      const result = await query(`
        INSERT INTO user_embeddings (user_id,text_category,text_role,embedding_model,embedding_version,embedding,source_text_hash)
        SELECT p.user_id,$2,'self',$3,$4,$5::vector,$6 FROM profiles p JOIN users u ON u.id=p.user_id
        WHERE p.user_id=$1 AND u.is_synthetic AND u.account_status='active' AND p.is_discoverable
          AND encode(digest(p.bio,'sha256'),'hex')=$6
        ON CONFLICT (user_id,text_category,text_role,embedding_model,embedding_version) DO UPDATE
        SET embedding=EXCLUDED.embedding,source_text_hash=EXCLUDED.source_text_hash,updated_at=now()
        WHERE user_embeddings.source_text_hash IS DISTINCT FROM EXCLUDED.source_text_hash
      `, [row.user_id, BIO_CATEGORY, BIO_MODEL, BIO_VERSION, JSON.stringify(vectors[i]), hash]);
      updated += result.rowCount;
    }
  }
  return { pending: rows.length, updated };
}

