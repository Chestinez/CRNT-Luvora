import {pool,query} from '../src/db.js';
import {createSnapshot,pageSnapshot} from '../src/recommendations/feed.js';
try {
  const {rows}=await query('SELECT id FROM users ORDER BY email LIMIT 1');
  if(!rows.length) throw new Error('Seed data first');
  const snap=await createSnapshot(rows[0].id);
  let cursor=0, scores=[];
  while(cursor<snap.total){const page=await pageSnapshot(rows[0].id,snap.id,cursor,30);scores.push(...page.items.map(x=>x.scoring.preferenceAlignmentScore).filter(x=>x!=null));cursor+=30;}
  console.log(JSON.stringify({eligible:snap.total,scored:scores.length,meanAlignment:scores.length?scores.reduce((a,b)=>a+b,0)/scores.length:null,coverage:snap.total? scores.length/snap.total:0,rejected:snap.rejected},null,2));
} finally {await pool.end();}
