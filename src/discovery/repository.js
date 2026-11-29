import { createHash } from 'node:crypto';

export const sourceHash = (title, body) => createHash('sha256').update(title + '\n' + body).digest('hex');

// Author data and private relationship information stay in SQL. Only consented public text is mapped.
const eligible = `
  SELECT p.id, p.author_id, p.title, p.body, p.post_type, p.published_at,
    COALESCE(profile.display_name, 'Fictional author') AS author,
    ARRAY(SELECT topic_key FROM post_topics WHERE post_id=p.id ORDER BY topic_key) AS topics
  FROM posts p
  JOIN users author ON author.id=p.author_id AND author.account_status='active' AND author.is_synthetic
  LEFT JOIN profiles profile ON profile.user_id=p.author_id
  LEFT JOIN relationship_pairs pair ON pair.id=p.relationship_pair_id
  WHERE p.publication_status='published' AND p.visibility='public' AND p.published_at <= now()
    AND NOT EXISTS (SELECT 1 FROM blocks b
      WHERE (b.blocker_id=$1 AND b.blocked_id IN (p.author_id,pair.user_low_id,pair.user_high_id))
         OR (b.blocked_id=$1 AND b.blocker_id IN (p.author_id,pair.user_low_id,pair.user_high_id)))
    AND (p.relationship_pair_id IS NULL OR (pair.relationship_status='confirmed' AND
      p.author_id IN (pair.user_low_id,pair.user_high_id) AND
      (SELECT count(*) FROM post_participant_approvals a
       JOIN users u ON u.id=a.user_id AND u.is_synthetic AND u.account_status='active'
       WHERE a.post_id=p.id AND a.approval_status='approved'
         AND a.user_id IN (pair.user_low_id,pair.user_high_id))=2))
`;

const mapEvent = row => ({ seq: Number(row.seq), id: row.event_id, postId: row.post_id, topic: row.topic,
  type: row.event_type, requestId: row.request_id, position: row.position, at: row.occurred_at });

export function createDiscoveryRepository(pool, { model, version }) {
  return {
    async syntheticViewer(id) {
      return Boolean((await pool.query(
        "SELECT 1 FROM users WHERE id=$1 AND is_synthetic AND account_status='active' AND email LIKE 'discovery-viewer-%@luvora.example'", [id],
      )).rowCount);
    },
    async posts(viewerId, { target = null, db = pool } = {}) {
      const { rows } = await db.query(`SELECT p.*, e.source_hash, e.embedding::text AS embedding
        FROM (${eligible}) p LEFT JOIN discovery_post_embeddings e
          ON e.post_id=p.id AND e.model=$2 AND e.version=$3
        WHERE ($4::uuid IS NULL OR p.id=$4) ORDER BY p.id`, [viewerId, model, version, target]);
      return rows.map(row => ({ id: row.id, title: row.title, body: row.body, author: row.author, authorId: row.author_id,
        postType: row.post_type === 'relationship' ? 'relationship_story' : row.post_type,
        topics: row.topics, publishedAt: row.published_at,
        ...(row.source_hash === sourceHash(row.title, row.body) && row.embedding
          ? { modelKey: model + ':' + version, vector: JSON.parse(row.embedding) } : {}) }));
    },
    async nearest(viewerId, vector, limit) {
      const { rows } = await pool.query(`SELECT p.id, p.title, p.body, e.source_hash, e.embedding <=> $4::vector AS distance
        FROM (${eligible}) p JOIN discovery_post_embeddings e
          ON e.post_id=p.id AND e.model=$2 AND e.version=$3
        WHERE e.source_hash=encode(digest(p.title || chr(10) || p.body, 'sha256'), 'hex')
        ORDER BY distance, p.id LIMIT $5`, [viewerId, model, version, JSON.stringify(vector), limit]);
      return rows.map(({ id, distance }) => ({ id, distance: Number(distance) }));
    },
    async settings(viewerId, db = pool) {
      const { rows: [row] } = await db.query('SELECT enabled,reset_through FROM discovery_settings WHERE viewer_id=$1', [viewerId]);
      return { enabled: row?.enabled ?? true, resetThrough: Number(row?.reset_through ?? 0) };
    },
    async events(viewerId) {
      const { rows } = await pool.query('SELECT * FROM discovery_events WHERE viewer_id=$1 ORDER BY seq', [viewerId]);
      return rows.map(mapEvent);
    },
    async locked(viewerId, work) {
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        await db.query('INSERT INTO discovery_settings(viewer_id) VALUES($1) ON CONFLICT DO NOTHING', [viewerId]);
        await db.query('SELECT 1 FROM discovery_settings WHERE viewer_id=$1 FOR UPDATE', [viewerId]);
        const result = await work(db);
        await db.query('COMMIT');
        return result;
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally {
        db.release();
      }
    },
    async existing(viewerId, id, db) {
      const { rows: [row] } = await db.query('SELECT * FROM discovery_events WHERE viewer_id=$1 AND event_id=$2', [viewerId, id]);
      return row && mapEvent(row);
    },
    async record(viewerId, event, db) {
      const { rowCount } = await db.query(`INSERT INTO discovery_events
        (viewer_id,event_id,event_type,post_id,topic,request_id,position)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [viewerId, event.id, event.type, event.postId, event.topic, event.requestId, event.position]);
      return Boolean(rowCount);
    },
    async update(viewerId, enabled, reset, db) {
      await db.query(`UPDATE discovery_settings SET enabled=COALESCE($2,enabled),
        reset_through=CASE WHEN $3 THEN COALESCE((SELECT max(seq) FROM discovery_events WHERE viewer_id=$1),0)
          ELSE reset_through END WHERE viewer_id=$1`, [viewerId, enabled, reset]);
      await db.query('DELETE FROM discovery_snapshots WHERE viewer_id=$1', [viewerId]);
    },
    async saveSnapshot(viewerId, id, items) {
      await pool.query('DELETE FROM discovery_snapshots WHERE expires_at <= now()');
      await pool.query("INSERT INTO discovery_snapshots VALUES($1,$2,now()+interval '20 minutes',$3)",
        [id, viewerId, JSON.stringify(items)]);
    },
    async snapshot(viewerId, id, db = pool) {
      const { rows: [row] } = await db.query(
        'SELECT items FROM discovery_snapshots WHERE viewer_id=$1 AND id=$2 AND expires_at>now()', [viewerId, id]);
      return row?.items;
    },
    async recordDelivery(viewerId, id, page) {
      if (!page.length) return;
      await pool.query(`INSERT INTO discovery_deliveries(snapshot_id,position,post_id)
        SELECT s.id, item.position, item.post_id
        FROM discovery_snapshots s CROSS JOIN unnest($3::int[], $4::uuid[]) AS item(position,post_id)
        WHERE s.id=$2 AND s.viewer_id=$1 AND s.expires_at>now() ON CONFLICT DO NOTHING`,
      [viewerId, id, page.map(item => item.position), page.map(item => item.id)]);
    },
    async wasDelivered(viewerId, event, db) {
      const { rowCount } = await db.query(`SELECT 1 FROM discovery_deliveries d
        JOIN discovery_snapshots s ON s.id=d.snapshot_id
        WHERE s.viewer_id=$1 AND s.id=$2 AND s.expires_at>now() AND d.position=$3 AND d.post_id=$4`,
      [viewerId, event.requestId, event.position, event.postId]);
      return Boolean(rowCount);
    },
  };
}
