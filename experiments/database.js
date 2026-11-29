import { cases, groups } from './dataset.js';
import { clean, createInference, hash, specs, version } from './models.js';
import { pool } from '../src/db.js';

const namespace = 'experiment-v1:%';
const action = process.argv[2];
const model = specs.embedding[0];
const revision = version('embedding');
try {
  if (action === 'seed') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(`SELECT id FROM users
        WHERE is_synthetic AND email ~ '^demo[0-9]+@luvora[.]example$'
        ORDER BY email LIMIT $1`, [groups.length + cases.length]);
      if (rows.length < groups.length + cases.length) throw new Error('Run the ordinary demo seed first');
      let index = groups.length;
      const insert = async (userId, category, role, content) => {
        if (!content.trim()) return;
        await client.query(`INSERT INTO user_text_profiles(user_id,text_category,text_role,content)
          VALUES ($1,$2,$3,$4) ON CONFLICT(user_id,text_category,text_role)
          DO UPDATE SET content=EXCLUDED.content WHERE user_text_profiles.content IS DISTINCT FROM EXCLUDED.content`,
        [userId, category, role, clean(content)]);
      };
      for (const [i, group] of groups.entries()) {
        const category = `experiment-v1:${group.id}:${group.category}`;
        await insert(rows[i].id, category, 'desired', group.desired);
        await insert(rows[i].id, category, 'self', group.viewerSelf);
        for (const fixture of group.cases) {
          const { id } = rows[index++];
          await insert(id, category, 'self', fixture.self);
          await insert(id, category, 'desired', fixture.candidateDesired);
        }
      }
      await client.query('COMMIT');
      console.log('Imported challenge text under experiment-v1 categories on synthetic accounts.');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } else if (action === 'embeddings') {
    const { rows } = await pool.query(`SELECT t.user_id,t.text_category,t.text_role,t.content
      FROM user_text_profiles t LEFT JOIN user_embeddings e
      ON e.user_id=t.user_id AND e.text_category=t.text_category AND e.text_role=t.text_role
      AND e.embedding_model=$2 AND e.embedding_version=$3
      AND e.source_text_hash=encode(digest(t.content,'sha256'),'hex')
      WHERE t.text_category LIKE $1 AND e.user_id IS NULL
      ORDER BY t.user_id,t.text_category,t.text_role`, [namespace, model, revision]);
    if (rows.length) {
      const engine = await createInference(['embedding']);
      try {
        const vectors = await engine.run('embedding', rows.map(row => [row.content]));
        for (const [i, row] of rows.entries()) {
          await pool.query(`INSERT INTO user_embeddings(user_id,text_category,text_role,embedding_model,embedding_version,embedding,source_text_hash)
            SELECT user_id,text_category,text_role,$4,$5,$6::vector,$7 FROM user_text_profiles
            WHERE user_id=$1 AND text_category=$2 AND text_role=$3 AND content=$8
            ON CONFLICT(user_id,text_category,text_role,embedding_model,embedding_version) DO UPDATE
            SET embedding=EXCLUDED.embedding, source_text_hash=EXCLUDED.source_text_hash, updated_at=now()`,
          [row.user_id, row.text_category, row.text_role, model, revision, JSON.stringify(vectors[i]), hash(row.content), row.content]);
        }
      } finally {
        await engine.dispose();
      }
    }
    console.log(`Processed ${rows.length} new or changed descriptions.`);
  } else if (action === 'vectors') {
    const result = await pool.query(`WITH fresh AS (
      SELECT e.* FROM user_embeddings e JOIN user_text_profiles t USING(user_id,text_category,text_role)
      WHERE e.text_category LIKE $1 AND e.embedding_model=$2 AND e.embedding_version=$3
      AND e.source_text_hash=encode(digest(t.content,'sha256'),'hex'))
      SELECT a.user_id AS viewer,b.user_id AS candidate,a.text_category,
      1-(a.embedding <=> b.embedding) AS cosine
      FROM fresh a JOIN fresh b ON a.text_category=b.text_category AND a.user_id<>b.user_id
      WHERE a.text_role='desired' AND b.text_role='self'
      ORDER BY a.text_category,a.user_id,b.user_id`, [namespace, model, revision]);
    console.table(result.rows.slice(0, 20));
    console.log(`${result.rowCount} directional pgvector comparisons (first 20 shown).`);
  } else {
    throw new Error('Expected seed, embeddings, or vectors');
  }
} finally {
  await pool.end();
}
