import {performance} from 'node:perf_hooks';
import {pool,query} from '../src/db.js';
import {createSnapshot,pageSnapshot} from '../src/recommendations/feed.js';

try {
  const {rows}=await query('SELECT id FROM users ORDER BY email LIMIT 1');
  if(!rows.length) throw new Error('Seed data first');
  const viewer=rows[0].id;
  const t=performance.now(), snap=await createSnapshot(viewer), rankedMs=performance.now()-t;
  const p=performance.now();await pageSnapshot(viewer,snap.id,0,12);const pageMs=performance.now()-p;
  console.log(JSON.stringify({datasetSize:Number((await query('SELECT count(*) FROM users')).rows[0].count),eligibleCount:snap.total,fullRankingMs:rankedMs,paginationMs:pageMs,memoryBytes:process.memoryUsage().heapUsed},null,2));
} finally {await pool.end();}
