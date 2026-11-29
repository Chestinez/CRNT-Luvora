import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createWorld } from './simulation.js';
import { algorithms, canRank, snapshot } from './domain.js';
import { context, evaluate, queryPools, selectConfiguration, summarize, trainReranker } from './benchmark.js';
import { explore } from './exploration.js';

const start = performance.now();
const output = new URL('./results/',import.meta.url);
await mkdir(output,{recursive:true});
const mechanisms = ['stated','latent','temporal'];
const development = mechanisms.map((mechanism,i)=>createWorld({mechanism,seed:271+i,size:120}));
const validation = mechanisms.map((mechanism,i)=>createWorld({mechanism,seed:1103+i,size:144}));
const model = trainReranker(development);
const sweep = selectConfiguration(validation,model.coeff);
const chosen = sweep[0];
const heldOut = [];
let exchange;
for (const [size,seed] of [[144,8101],[480,8301],[1000,8501]]) {
  for (const [i,mechanism] of mechanisms.entries()) {
    const started = performance.now();
    const world = createWorld({size,seed:seed+i,mechanism});
    const day = 64;
    const queries = queryPools(world,day,chosen.window);
    const methods = Object.fromEntries(algorithms.map(name=>[name,evaluate(queries,name,model.coeff,chosen.cap,size)]));
    heldOut.push({datasetId:world.datasetId,size,seed:world.seed,mechanism,day,events:world.events.length,
      wallMs:performance.now()-started,methods});
    if (size===480 && mechanism==='temporal') {
      const ctx = context(world,day);
      const hashes = new Map(ctx.profiles.map(profile=>[profile.id,snapshot(profile).hash]));
      exchange = {datasetId:world.datasetId,size,day,queries,
        profiles:ctx.profiles.map(({id,tags})=>({id,tags})),
        train:world.events.filter(row=>row.day<day && ['save','like','request','not_my_type'].includes(row.type))
          .filter(row=>hashes.get(row.target)===row.features.hash)
          .map(({viewer,target,day,type})=>({viewer,target,day,label:type==='not_my_type' ? -1 : 1}))};
    }
  }
}
const temporalWorld = createWorld({mechanism:'temporal',size:144,seed:9211});
const timelineViewer = temporalWorld.profilesAt(42).find(p=>p.scenario==='shift');
const timelineIds = new Set(temporalWorld.profilesAt(42).filter(p=>['steady','multi'].includes(p.scenario) &&
  [0,1].includes(p.group) && canRank(timelineViewer,p,42)).map(p=>p.id));
const timeline = [42,46,50,57,64,69].map(day=>{
  const ctx = context(temporalWorld,day,chosen.window);
  const viewer = ctx.byId.get(timelineViewer.id);
  const candidates = ctx.profiles.filter(p=>timelineIds.has(p.id));
  const selected = new Map(candidates.map(p=>[p.id,p]));
  const eligible = candidates.map(candidate=>({id:candidate.id,group:candidate.group,scenario:candidate.scenario,
    features:ctx.features(viewer,candidate),label:temporalWorld.outcome(viewer,candidate,day)}));
  const summary = {};
  for (const method of ['structured','fixed80','trait_hybrid','reciprocal']) {
    const ranked = evaluate([{viewer:viewer.id,scenario:viewer.scenario,eligible}],method,model.coeff,chosen.cap,144);
    summary[method] = ranked.ranks[0].top5.filter(id=>selected.get(id).group===0).length;
  }
  return {day,viewer:viewer.id,pool:candidates.length,quietTop5:summary,
    quietPositiveEvents:temporalWorld.events.filter(e=>e.day<day && e.day>=43 && e.viewer===viewer.id &&
      ['save','like','request'].includes(e.type) && e.features.tags.includes('quiet_evenings')).length};
});
const exploration = [45,62,91,102,221,318,444,502].map(seed=>({seed,...explore(seed)}));
const result = {protocolVersion:1,node:process.version,platform:process.platform,chosen,sweep,model,
  development:development.map(({datasetId,seed,size,mechanism})=>({datasetId,seed,size,mechanism})),
  validation:validation.map(({datasetId,seed,size,mechanism})=>({datasetId,seed,size,mechanism})),
  heldOut,summary:summarize(heldOut),timeline,exploration:exploration.map(({policies,...run})=>({
    ...run,policies:Object.fromEntries(Object.entries(policies).map(([name,{log,...metrics}])=>[name,metrics])),
  })),wallMs:performance.now()-start,rssMiB:process.memoryUsage().rss/1024**2};
await writeFile(new URL('metrics.json',output),JSON.stringify(result));
await writeFile(new URL('model-input.json',output),JSON.stringify(exchange));
await writeFile(new URL('bandit-log.json',output),JSON.stringify(exploration[0].policies.epsilon.log));
console.log(JSON.stringify({chosen,model,summary:result.summary,timeline,wallMs:result.wallMs,rssMiB:result.rssMiB},null,2));

