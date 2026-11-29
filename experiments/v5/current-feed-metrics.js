import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createV5TestApp } from '../../tests/v5-test-app.js';
import { dispatch } from '../../tests/discovery-dispatch.js';

const id = n => 'b2000000-0000-4000-8000-' + String(n).padStart(12, '0');
const {app, query, close} = await createV5TestApp();
delete process.env.LUVORA_PROFILE_BIO_LAB;
delete process.env.LUVORA_ONBOARDING_DEMO;
const viewer = id(1);
const timings = [];
async function seed(first, last) {
  await query(`INSERT INTO users(id,email) SELECT
    ('b2000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
    'ranking-metrics-' || n || '@test.example' FROM generate_series($1::int,$2::int) n`, [first,last]);
  await query(`INSERT INTO profiles(user_id,display_name,birth_date,gender_identity,region_code,bio,relationship_goal)
    SELECT u.id, 'Fictional ' || n, '1996-01-01'::date, 'nonbinary', 'SG', 'Synthetic fixture', 'long-term'
    FROM generate_series($1::int,$2::int) n JOIN users u
      ON u.id=('b2000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid`, [first,last]);
  await query(`INSERT INTO partner_preferences(user_id,preferred_age_min,preferred_relationship_goals)
    SELECT u.id,21,ARRAY['long-term'] FROM generate_series($1::int,$2::int) n JOIN users u
      ON u.id=('b2000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid`, [first,last]);
  for (const [table,key,value] of [['user_traits','trait_key','score'],['preference_items','feature_key','desired_value']]) {
    await query(`INSERT INTO ${table}(user_id,${key},${value}) SELECT u.id,k,(n*multiplier)%101
      FROM generate_series($1::int,$2::int) n JOIN users u
      ON u.id=('b2000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
      CROSS JOIN (VALUES ('sociability',7),('communication',11),('planning',19)) AS features(k,multiplier)`, [first,last]);
  }
}
async function feed(mode, suffix = '') {
  const r = await dispatch(app,'GET','/api/discover?viewer=' + viewer + '&mode=' + mode + '&limit=12' + suffix);
  assert.equal(r.status,200,JSON.stringify(r.value));
  return r.value;
}
async function save(n) {
  const result = await dispatch(app,'POST','/api/interactions',{body:{
    viewerId:viewer,targetUserId:id(n),eventType:'profile_saved',idempotencyKey:randomUUID(),
  }});
  assert.equal(result.status,201);
}
async function time(operation) {
  for(let i=0;i<4;i++)await operation();
  const times=[];
  for(let i=0;i<20;i++){
    const start=performance.now();
    await operation();
    times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  return {samples:times.length,p50:(times[9]+times[10])/2,p95:times[18]};
}
try {
  await seed(1,120);
  await save(2);
  await save(3);
  for(const profiles of [120,1000]){
    if(profiles===1000)await seed(121,1000);
    const cached=await feed('for-you');
    timings.push({profiles,eligible:cached.total,
      compatibilityFresh:await time(()=>feed('compatibility')),
      forYouFresh:await time(()=>feed('for-you')),
      forYouCached:await time(()=>feed('for-you','&snapshot='+cached.snapshotId+'&cursor='+cached.nextCursor))});
  }
  const initial=await feed('compatibility');
  const first=initial.items[0].profile.id;
  const second=initial.items[1].profile.id;
  await query('INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2)',[viewer,first]);
  await query('UPDATE profiles SET is_discoverable=false WHERE user_id=$1',[second]);
  const cached=await feed('compatibility','&snapshot='+initial.snapshotId);
  const next=await feed('compatibility','&snapshot='+initial.snapshotId+'&cursor='+cached.nextCursor);
  const fresh=await feed('compatibility');
  const stale = {blockStillVisible:cached.items.some(item=>item.profile?.id===first),
    hiddenStillVisible:cached.items.some(item=>item.profile?.id===second),
    cachedPageSize:cached.items.length, cachedTotal:cached.total, freshTotal:fresh.total,
    repeatedAcrossPages:next.items.some(item=>cached.items.some(prior=>prior.profile?.id===item.profile?.id))};
  const output={node:process.version,transport:'in-process Express and PGlite',timings,stale};
  const file=process.argv.slice(2).find(value=>!value.startsWith('--')) ??
    new URL('./results/current-feed-metrics.json',import.meta.url);
  await writeFile(file,JSON.stringify(output,null,2)+'\n');
  console.log(JSON.stringify(output,null,2));
  if(process.argv.includes('--require-recheck')){
    assert.equal(stale.blockStillVisible,false);
    assert.equal(stale.hiddenStillVisible,false);
    assert.equal(stale.repeatedAcrossPages,false);
    assert.equal(stale.cachedPageSize,12);
    assert.equal(stale.cachedTotal,stale.freshTotal);
  }
} finally { await close(); }

