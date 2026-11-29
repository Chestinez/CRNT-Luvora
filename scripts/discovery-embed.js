import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { embedHybrid, loadHybridModel } from '../experiments/hybrid-models.js';
import { embeddingSpec } from '../src/discovery/index.js';
import { sourceHash } from '../src/discovery/repository.js';

export async function embedPosts(posts) {
  const engine = await loadHybridModel('bge');
  try {
    const start = performance.now();
    const vectors = await embedHybrid(engine, 'bge', posts.map(post => ({
      role: 'self', text: post.title + '\n' + post.body,
    })));
    return { vectors, inferenceMs: performance.now() - start, loadMs: engine.loadMs };
  } finally {
    await engine.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.env.NODE_ENV === 'production' || process.env.LUVORA_DISCOVERY_LAB !== '1') throw new Error('Discovery lab is disabled.');
  const { pool } = await import('../src/db.js');
  const { model, version } = embeddingSpec;
  try {
    const { rows } = await pool.query(`SELECT p.id,p.title,p.body FROM posts p JOIN users u ON u.id=p.author_id AND u.is_synthetic
      LEFT JOIN discovery_post_embeddings e ON e.post_id=p.id AND e.model=$1 AND e.version=$2
      LEFT JOIN relationship_pairs pair ON pair.id=p.relationship_pair_id
      WHERE p.visibility='public' AND p.publication_status='published' AND p.published_at<=now()
        AND (p.relationship_pair_id IS NULL OR (pair.relationship_status='confirmed' AND
          (SELECT count(*) FROM post_participant_approvals a WHERE a.post_id=p.id AND a.approval_status='approved'
             AND a.user_id IN (pair.user_low_id,pair.user_high_id))=2))
        AND (e.source_hash IS NULL OR e.source_hash<>encode(digest(p.title || chr(10) || p.body,'sha256'),'hex'))`, [model, version]);
    if (rows.length) {
      const { vectors, loadMs, inferenceMs } = await embedPosts(rows);
      for (const [i, post] of rows.entries()) {
        await pool.query(`INSERT INTO discovery_post_embeddings VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(post_id,model,version) DO UPDATE SET source_hash=EXCLUDED.source_hash,embedding=EXCLUDED.embedding`,
        [post.id, model, version, sourceHash(post.title, post.body), JSON.stringify(vectors[i])]);
      }
      console.log(JSON.stringify({ embedded: rows.length, loadMs, inferenceMs }));
    } else console.log('No public Discovery embeddings need refresh.');
  } finally {
    await pool.end();
  }
}
