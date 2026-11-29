import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { learn, score, snapshot, tasteFit, traitSuggestions } from '../experiments/v5/domain.js';
import { createWorld } from '../experiments/v5/simulation.js';
import { context, queryPools } from '../experiments/v5/benchmark.js';
import { explore } from '../experiments/v5/exploration.js';
import { createV5TestApp } from './v5-test-app.js';
import { dispatch } from './discovery-dispatch.js';

const quiet={tags:['quiet_evenings'],traits:{sociability:30},revision:1};
const lively={tags:['lively_events'],traits:{sociability:70},revision:1};

test('catalogue keeps nearby concepts distinct and leaves ambiguous or missing traits unasserted',()=>{
  assert.deepEqual(traitSuggestions('quiet'),[]);
  assert.deepEqual(traitSuggestions('Socially active but soft-spoken.'),['soft_spoken']);
  assert.deepEqual(traitSuggestions('Introverted, enjoys quiet evenings, calm under pressure.'),
    ['quiet_evenings','introverted','calm_under_pressure']);
  assert.deepEqual(snapshot({tags:[],traits:{},mbti:'INTJ'}).traits,{});
});

test('chronology and visible features are immutable, duplicates do not increase confidence, undo removes evidence',()=>{
  const shown=Array.from({length:12},(_,target)=>({viewer:1,target,day:1,type:'impression'}));
  const candidate=structuredClone(quiet), previous=snapshot(candidate);
  candidate.traits.sociability=90;candidate.tags=['lively_events'];candidate.revision++;
  const first={viewer:1,target:1,day:2,type:'save',features:previous};
  const past=[...shown,first];
  const base=learn(past,5).get(1);
  assert.deepEqual(learn([...past,{...first,day:4,features:snapshot(candidate)},{...first,target:2,day:6}],5).get(1),base);
  assert.equal(previous.traits.sociability,30);
  assert.ok(tasteFit(base,quiet,true).fit>tasteFit(base,lively,true).fit);
  assert.equal(tasteFit(learn([...past,{...first,day:4,type:'unsave'}],5).get(1),quiet,true).fit,0.5);
});

test('distinct cross-day evidence responds to a shift, old evidence fades, cold start falls back',()=>{
  const show=Array.from({length:14},(_,target)=>({viewer:1,target,day:1,type:'impression'}));
  const batch=(start,day,profile)=>Array.from({length:4},(_,i)=>({
    viewer:1,target:start+i,day:day+i,type:'like',features:snapshot(profile),
  }));
  const older=[...show,...batch(1,2,lively)];
  const changed=[...older,...batch(5,37,quiet)];
  const age=learn(older,45).get(1), recent=learn(changed,45).get(1);
  assert.ok(tasteFit(age,lively,true).fit>tasteFit(age,quiet,true).fit);
  assert.ok(tasteFit(recent,quiet,true).fit>tasteFit(recent,lively,true).fit);
  assert.ok(tasteFit(learn(older,400).get(1),lively,true).confidence<0.001);
  assert.equal(score('trait_hybrid',{base:0.7,confidence:0,hybrid:0}),0.7);
  const oneSided={forwardFit:0.9,reverseFit:0.2};
  const balanced={forwardFit:0.65,reverseFit:0.65};
  for(const name of ['reciprocal','geometric','minimum'])assert.ok(score(name,balanced)>score(name,oneSided));
});

test('future interaction mutations leave cutoff features untouched and real propensities are finite',()=>{
  const world=createWorld({size:45,seed:41,mechanism:'latent'});
  const frozen={...world,events:world.events.filter(event=>event.day<52)};
  const first=queryPools(world,52,[7,45],10);
  assert.deepEqual(queryPools(frozen,52,[7,45],10),first);
  assert.ok(context(world,52).profiles.length>0);
  const result=explore(131);
  assert.ok(result.staticPolicy.ess<=result.staticPolicy.matches+1e-9);
  assert.ok(result.policies.epsilon.log.every(row=>[0.05,0.85].some(value=>Math.abs(row.probability-value)<1e-12)));
});

test('Express lab stores and replays versioned actions on isolated PostgreSQL', async t=>{
  const {app,query,close}=await createV5TestApp();t.after(close);
  const root='/api/matching-v5/';
  const request=(method,path,body,cookie)=>dispatch(app,method,root+path,{body,cookie});
  const session=await request('POST','session',{viewer:0});
  assert.equal(session.status,200);
  const cookie=[session.headers['set-cookie']].flat()[0].split(';')[0];
  const call=(path,body)=>request(body===undefined?'GET':'POST',path,body,cookie);
  const feed=async()=> (await call('feed',{method:'trait_hybrid'})).value;
  assert.equal((await request('GET','state')).status,401);
  const first=await feed();
  assert.ok(first.cards.length);
  const card=first.cards[0];
  const event=(type,id=randomUUID())=>call('event',{id,delivery:first.delivery,position:card.position,target:card.id,type});
  assert.equal((await event('save')).status,409);
  assert.equal((await event('impression')).value.recorded,true);
  const key=randomUUID();
  const saves=await Promise.all([event('save',key),event('save',key)]);
  assert.deepEqual(saves.map(row=>row.value.recorded).sort(),[false,true]);
  assert.equal((await event('save')).value.recorded,false);
  const desired=(await call('state')).value.stated.sociability;
  const different=desired>50 ? 0 : 100;
  assert.equal((await call('change',{type:'edit',target:card.id,value:different})).status,200);
  const savedState=(await call('state')).value;
  assert.equal(savedState.recent.find(row=>row.type==='save').version,1);
  const changed=await feed();
  const edited=changed.cards.find(row=>row.id===card.id);
  assert.equal(edited.revision,2);
  assert.ok(edited.compatibility<card.compatibility);
  assert.equal((await call('change',{type:'advance',value:30})).value.day,40);
  assert.equal((await call('state')).value.stated.sociability,savedState.stated.sociability);
  assert.equal((await call('change',{type:'preference',value:27})).value.stated.sociability,27);
  await call('change',{type:'block',target:card.id});
  assert.ok(!(await feed()).cards.some(row=>row.id===card.id));
  assert.equal((await event('request')).status,409);
  await call('change',{type:'personalize',value:false});
  assert.equal((await feed()).method,'structured');
  assert.equal((await call('change',{type:'reset'})).value.eventCount,0);
  const another=await request('POST','session',{viewer:1});
  assert.notEqual([another.headers['set-cookie']].flat()[0].split(';')[0],cookie);
  assert.equal((await query('SELECT count(*)::int AS n FROM matching_v5_lab_sessions')).rows[0].n,2);
  const times=[];
  for(let i=0;i<12;i++){
    const start=performance.now();
    assert.ok((await feed()).cards.length);
    times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  console.log('V5_IN_PROCESS_FEED '+JSON.stringify({samples:times.length,p50:times[5],p95:times[11]}));
  await query('ALTER TABLE matching_v5_lab_sessions RENAME TO matching_v5_lab_unavailable');
  assert.equal((await call('state')).status,503);
  await query('ALTER TABLE matching_v5_lab_unavailable RENAME TO matching_v5_lab_sessions');
  assert.equal((await call('state')).status,200);
  delete process.env.LUVORA_MATCHING_V5_LAB;
  assert.equal((await call('state')).status,404);
});

