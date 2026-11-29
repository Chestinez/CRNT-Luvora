import { randomUUID } from 'node:crypto';
import { canRank, catalogue, features, learn, score, snapshot, traitSuggestions } from './domain.js';
import { createWorld } from './simulation.js';
import { rankForYou, learnTrait } from '../../src/recommendations/learning.js';
import { dayMs, epoch, dimensions } from './domain.js';

export const choices = ['structured','fixed80','adaptive','trait_hybrid','viewer_only','reciprocal','geometric','minimum'];
const allowed = ['impression','open','save','unsave','like','dismiss','not_my_type','request'];
const isUUID = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
let fixtures;
export const labEnabled = () => process.env.NODE_ENV !== 'production' && process.env.LUVORA_MATCHING_V5_LAB === '1';
const problem = (status,message) => Object.assign(new Error(message),{status});
const nextClock = state => state.day + (state.seq + 1) / 1_000_000;
const canShow = (state,target) => target && !state.hidden.includes(target.id) &&
  canRank(state.profiles.find(p=>p.id===state.viewer),target,state.day);
const expose = (state,target) => ({
  id:target.id,name:target.displayName,tags:target.tags,traits:target.traits,revision:target.revision,
  saved:state.events.some(event=>event.target===target.id && event.type==='save') &&
    state.events.findLast(event=>event.target===target.id && ['save','unsave'].includes(event.type))?.type==='save',
});

export function initialLab(viewer) {
  fixtures ??= createWorld({size:32,seed:4101,mechanism:'temporal'}).profilesAt(0);
  if (!fixtures.some(p=>p.id===viewer)) throw problem(400,'Choose a fictional viewer from the list.');
  return {viewer, profiles:structuredClone(fixtures),day:10,seq:0,events:[],hidden:[],muted:[],deliveries:[],enabled:true};
}

function ranking(state, method) {
  const viewer = state.profiles.find(p=>p.id===state.viewer);
  const allEvidence = state.enabled ? state.events : [];
  const numeric = learn(allEvidence,nextClock(state));
  const learned = numeric.get(viewer.id);
  if (learned) for (const window of learned.windows) for (const tag of state.muted) delete window.tags[tag];
  const history = allEvidence.filter(event=>event.features && ['open','save','request'].includes(event.type))
    .map(event=>({context:'romantic',eventType:{open:'profile_opened',save:'profile_saved',request:'connection_requested'}[event.type],
      createdAt:new Date(epoch + event.day*dayMs),traits:event.features.traits}));
  const legacy = Object.fromEntries(dimensions.map(key=>[key,learnTrait(history,key,new Date(epoch+nextClock(state)*dayMs)).value]));
  const ranker = state.enabled ? method : 'structured';
  return state.profiles.filter(target=>canShow(state,target)).map(target=>{
    const f = features(viewer,target,numeric,0);
    f.fixed = rankForYou(f.base,legacy,target);
    return {target,f,rank:score(ranker,f)};
  }).sort((a,b)=>b.rank-a.rank || a.target.id-b.target.id);
}

export function feedLab(state,method) {
  if (!choices.includes(method)) throw problem(400,'Unknown ranking algorithm.');
  const rows = ranking(state,method).slice(0,12);
  const delivery = {id:randomUUID(),policy:'v5-lab-1:'+method,rows:rows.map(({target})=>({target:target.id,features:snapshot(target)}))};
  state.deliveries = [...state.deliveries.slice(-7),delivery];
  return {delivery:delivery.id,method:state.enabled ? method : 'structured',
    cards:rows.map(({target,f,rank},position)=>({...expose(state,target),position,compatibility:f.base,
      coverage:f.coverage,confidence:f.confidence,rank})),
    day:state.day,enabled:state.enabled};
}

export function actionLab(state,input) {
  const { id, target, delivery, position, type } = input ?? {};
  if (!isUUID(id) || !isUUID(delivery) || !allowed.includes(type) || !Number.isInteger(target) || !Number.isInteger(position))
    throw problem(400,'Invalid action.');
  const existing = state.events.find(event=>event.id===id);
  if (existing) {
    if (existing.target!==target || existing.type!==type || existing.delivery!==delivery || existing.position!==position)
      throw problem(409,'The action key is already used.');
    return {recorded:false};
  }
  if (!state.enabled) return {recorded:false};
  const batch = state.deliveries.find(row=>row.id===delivery);
  const supplied = batch?.rows[position];
  if (supplied?.target!==target || !canShow(state,state.profiles.find(p=>p.id===target))) throw problem(409,'This card is no longer available.');
  const same = event => event.target===target && event.delivery===delivery && event.position===position;
  if (type==='impression' && state.events.some(event=>same(event) && event.type===type)) return {recorded:false};
  if (type!=='impression' && !state.events.some(event=>same(event) && event.type==='impression')) throw problem(409,'View the card first.');
  const previous = state.events.findLast(event=>event.target===target && ['save','unsave'].includes(event.type));
  if (type==='save' && previous?.type==='save') return {recorded:false};
  if (type==='unsave' && previous?.type!=='save') return {recorded:false};
  if (type==='request' && state.events.some(event=>event.type==='request' && event.target===target)) return {recorded:false};
  if (state.events.length>=1200) throw problem(429,'Session action limit reached. Reset learning to continue.');
  state.events.push({id,target,delivery,position,type,viewer:state.viewer,day:nextClock(state),
    policy:batch.policy,features:supplied.features});
  state.seq++;
  if (type==='dismiss') state.hidden.push(target);
  return {recorded:true,version:supplied.features.revision};
}

export function changeLab(state,input) {
  const { type, value, target } = input ?? {};
  const viewer = state.profiles.find(p=>p.id===state.viewer);
  const person = state.profiles.find(p=>p.id===target);
  if (type==='advance' && [1,7,30].includes(value)) state.day+=value;
  else if (type==='reset') { state.events=[]; state.deliveries=[]; state.hidden=[]; state.muted=[]; }
  else if (type==='personalize' && typeof value==='boolean') { state.enabled=value; state.deliveries=[]; }
  else if (type==='preference' && Number.isInteger(value) && value>=0 && value<=100) {
    viewer.desiredTraits={...viewer.desiredTraits,sociability:value};
    viewer.revision++;
  } else if (type==='mute' && Object.hasOwn(catalogue,value)) state.muted=[...new Set([...state.muted,value])];
  else if (type==='edit' && person && target!==state.viewer && Number.isInteger(value) && value>=0 && value<=100) {
    person.traits={...person.traits,sociability:value};
    person.revision++;
  } else if (type==='block' && person && target!==state.viewer) viewer.blockedIds=[...new Set([...viewer.blockedIds,target])];
  else if ((type==='withdraw' || type==='forget') && person && target!==state.viewer) {
    person.discoverable=false;
    state.deliveries=[];
    if (type==='forget') { state.profiles=state.profiles.filter(p=>p.id!==target);state.events=state.events.filter(event=>event.target!==target); }
  } else throw problem(400,'Unsupported change.');
}

export function inspectLab(state) {
  const viewer = state.profiles.find(p=>p.id===state.viewer);
  const taste = learn(state.enabled ? state.events : [],nextClock(state)).get(viewer.id);
  return { viewer:viewer.id, stated:viewer.desiredTraits, revision:viewer.revision, day:state.day,
    enabled:state.enabled, muted:state.muted, eventCount:state.events.length,
    recent:state.events.slice(-10).map(({type,target,day,features})=>({type,target,day,version:features.revision})),
    taste:taste?.windows.map(({tags,confidence,evidence})=>({
      tags:Object.fromEntries(Object.entries(tags).filter(([key])=>!state.muted.includes(key))), confidence,evidence,
    })) ?? [] };
}

export function createV5Router(express,query) {
  const router = express.Router();
  router.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if (!labEnabled()) return res.status(404).json({error:'Matching V5 lab is disabled.'});
    if (req.get('sec-fetch-site')==='cross-site') return res.status(403).json({error:'Cross-site requests are unavailable.'});
    next();
  });
  router.get('/options',(_req,res)=>res.json({viewers:[0,1,2,3,4,5],choices,tags:Object.keys(catalogue)}));
  router.post('/session',async (req,res)=>{
    const viewer=req.body?.viewer;
    if (![0,1,2,3,4,5].includes(viewer)) throw problem(400,'Invalid fictional viewer.');
    const id=randomUUID();
    await query('DELETE FROM matching_v5_lab_sessions WHERE expires_at<=now()');
    await query('INSERT INTO matching_v5_lab_sessions(id,state) VALUES($1,$2)',[id,JSON.stringify(initialLab(viewer))]);
    res.cookie('luvora_v5',id,{path:'/api/matching-v5',httpOnly:true,sameSite:'strict',secure:req.secure,maxAge:14_400_000});
    res.json({viewer});
  });
  const idOf = req => {
    const id=req.headers.cookie?.split(/;\s*/).find(value=>value.startsWith('luvora_v5='))?.slice('luvora_v5='.length);
    if (!isUUID(id)) throw problem(401,'Start a fictional session first.');
    return id;
  };
  const read = async id => {
    const { rows:[row] }=await query('SELECT state,revision FROM matching_v5_lab_sessions WHERE id=$1 AND expires_at>now()',[id]);
    if (!row) throw problem(401,'Fictional session expired.');
    return row;
  };
  const mutate = async (req,work) => {
    const id=idOf(req);
    for (let i=0;i<5;i++) {
      const {state,revision}=await read(id);
      const output=work(state);
      const {rowCount}=await query(`UPDATE matching_v5_lab_sessions SET state=$3,revision=revision+1
        WHERE id=$1 AND revision=$2 AND expires_at>now()`,[id,revision,JSON.stringify(state)]);
      if (rowCount) return output;
    }
    throw problem(409,'Concurrent update. Retry the action.');
  };
  router.get('/state',async(req,res)=>res.json(inspectLab((await read(idOf(req))).state)));
  router.post('/feed',async(req,res)=>res.json(await mutate(req,state=>feedLab(state,req.body?.method))));
  router.post('/event',async(req,res)=>res.json(await mutate(req,state=>actionLab(state,req.body))));
  router.post('/impressions',async(req,res)=>{
    const {delivery,cards}=req.body ?? {};
    if (!isUUID(delivery) || !Array.isArray(cards) || cards.length>12) throw problem(400,'Invalid impression batch.');
    res.json(await mutate(req,state=>({recorded:cards.filter(card=>actionLab(state,{...card,delivery,type:'impression'}).recorded).length})));
  });
  router.post('/change',async(req,res)=>{
    const result=await mutate(req,state=>{
      changeLab(state,req.body);
      return inspectLab(state);
    });
    res.json(result);
  });
  router.post('/suggest', (req,res)=>{
    const text=req.body?.text;
    if (typeof text!=='string' || text.length>300) throw problem(400,'Enter a short description.');
    res.json({suggestions:traitSuggestions(text)});
  });
  router.use((error,_req,res,_next)=>res.status(error.status ?? 503).json({error:error.status ? error.message : 'V5 lab storage unavailable.'}));
  return router;
}

