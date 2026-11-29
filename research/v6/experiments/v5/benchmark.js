import { performance } from 'node:perf_hooks';
import { learnTrait, rankForYou } from '../../src/recommendations/learning.js';
import { algorithms, canRank, dayMs, epoch, features, learn, predictor, random, score } from './domain.js';

const positive = new Set(['save','like','request']);
export const mean = xs => xs.reduce((a,b) => a+b,0) / Math.max(1,xs.length);
const sum = xs => xs.reduce((a,b) => a+b,0);
const sigmoid = x => 1 / (1 + Math.exp(-x));

function legacy(world, day) {
  const events = new Map();
  for (const row of world.events) {
    if (row.day >= day) break;
    if (!['open','save','request'].includes(row.type)) continue;
    if (!events.has(row.viewer)) events.set(row.viewer, []);
    events.get(row.viewer).push(row);
  }
  const revisions = new Map();
  for (const [viewer, history] of events) {
    const trigger = history.findLast(row => row.type !== 'open');
    if (!trigger) { events.set(viewer, {}); continue; }
    if (!revisions.has(trigger.day)) revisions.set(trigger.day, new Map(world.profilesAt(trigger.day).map(p => [p.id,p])));
    const profiles = revisions.get(trigger.day);
    const observed = history.filter(row => row.day <= trigger.day).map(row => ({
      context: 'romantic', eventType: { open:'profile_opened',save:'profile_saved',request:'connection_requested' }[row.type],
      createdAt: new Date(epoch + row.day * dayMs), traits: profiles.get(row.target)?.traits,
    }));
    events.set(viewer, Object.fromEntries(['sociability','communication','planning'].map(key =>
      [key, learnTrait(observed,key,new Date(epoch + trigger.day * dayMs)).value])));
  }
  return events;
}

export function collaboration(events, day) {
  const users = new Map(), items = new Map();
  for (const event of events) {
    if (event.day >= day) continue;
    if (!positive.has(event.type)) continue;
    if (!users.has(event.viewer)) users.set(event.viewer, new Set());
    if (!items.has(event.target)) items.set(event.target, new Set());
    users.get(event.viewer).add(event.target);
    items.get(event.target).add(event.viewer);
  }
  const max = Math.max(1,...[...items.values()].map(set => set.size));
  const sim = (a,b) => {
    if (!a?.size || !b?.size) return 0;
    const [small,big] = a.size <= b.size ? [a,b] : [b,a];
    let overlap = 0;
    for (const value of small) overlap += Number(big.has(value));
    return overlap / Math.sqrt(a.size*b.size) * (overlap / (overlap+3));
  };
  return (viewer, candidate) => {
    const u = users.get(viewer), c = items.get(candidate);
    const itemsFit = [...(u ?? [])].filter(id => id !== candidate).map(id => sim(c,items.get(id)));
    const usersFit = [...(c ?? [])].filter(id => id !== viewer).map(id => sim(u,users.get(id)));
    return { popular: (c?.size ?? 0)/max, item: mean(itemsFit.sort((a,b)=>b-a).slice(0,5)),
      user: mean(usersFit.sort((a,b)=>b-a).slice(0,5)) };
  };
}

export function context(world, day, window = [7,45]) {
  const profiles = world.profilesAt(day);
  const states = learn(world.events,day,...window);
  const old = legacy(world,day);
  const graph = collaboration(world.events,day);
  return { profiles, byId: new Map(profiles.map(profile => [profile.id,profile])),
    features(viewer,candidate) {
      const f = features(viewer,candidate,states,0,graph(viewer.id,candidate.id));
      f.fixed = rankForYou(f.base,old.get(viewer.id) ?? {},candidate);
      return f;
    } };
}

export function trainReranker(worlds) {
  const examples = [];
  for (const world of worlds) {
    const cutoff = 28;
    const ctx = context(world,cutoff);
    const accepted = new Set(world.events.filter(row => row.day >= cutoff && row.day < 40 && row.type === 'accepted')
      .map(row => [row.day,row.viewer,row.position].join(':')));
    for (const row of world.events) {
      if (row.day < cutoff || row.day >= 40 || row.type !== 'impression') continue;
      const viewer = ctx.byId.get(row.viewer), candidate = ctx.byId.get(row.target);
      if (!viewer || !candidate || !canRank(viewer,candidate,cutoff)) continue;
      examples.push([predictor(ctx.features(viewer,candidate)), Number(accepted.has([row.day,row.viewer,row.position].join(':')))]);
    }
  }
  const coeff = Array(10).fill(0);
  for (let epoch = 0; epoch < 140; epoch++) {
    const grad = coeff.map(() => 0);
    for (const [x,y] of examples) {
      const err = sigmoid(x.reduce((s,v,i) => s+v*coeff[i+1],coeff[0])) - y;
      grad[0] += err;
      x.forEach((value,i) => { grad[i+1] += err*value; });
    }
    grad.forEach((value,i) => { coeff[i] -= 1.25*(value/examples.length + (i ? 0.003*coeff[i] : 0)); });
  }
  return { coeff, examples: examples.length, positives: examples.filter(([,y]) => y).length };
}

export function queryPools(world, day, window, count = 100) {
  const ctx = context(world,day,window);
  const rng = random(world.seed + day * 709);
  const order = ctx.profiles.map(viewer => ({viewer,n:rng()})).sort((a,b)=>a.n-b.n).slice(0,count);
  return order.map(({viewer}) => ({
    viewer: viewer.id, scenario: viewer.scenario, eligible: ctx.profiles.filter(p => canRank(viewer,p,day))
      .map(candidate => ({candidate,n:rng()})).sort((a,b)=>a.n-b.n).slice(0,40)
      .map(({candidate}) => ({
        id: candidate.id, scenario: candidate.scenario, group: candidate.group,
        features: ctx.features(viewer,candidate), label: world.outcome(viewer,candidate,day),
      })),
  }));
}

const dcg = grades => sum(grades.map((grade,i) => (2**grade-1)/Math.log2(i+2)));
const quality = (ranked, ideal, k, key = 'mutual') => {
  const maximum = dcg(ideal[key].slice(0,k));
  return maximum ? dcg(ranked.slice(0,k).map(row => row.label[key]))/maximum : null;
};
const avgKnown = xs => {
  const known = xs.filter(x => x != null);
  return known.length ? mean(known) : null;
};

export function evaluate(queries, method, model, cap, size, customScore) {
  const start = performance.now();
  const exposure = Array(size).fill(0);
  const ranks = queries.map(({ viewer, scenario, eligible }) => {
    const ranked = eligible.map(row => ({ ...row, value: customScore ? customScore(viewer,row) : score(method,row.features,model,cap) }))
      .sort((a,b)=>b.value-a.value || a.id-b.id);
    const ideal = Object.fromEntries(['forward','reverse','mutual'].map(key => [key, eligible.map(row => row.label[key]).sort((a,b)=>b-a)]));
    const top = ranked.slice(0,10);
    top.forEach(row => exposure[row.id]++);
    const relevant = ideal.mutual.filter(x => x>0).length;
    const found = top.filter(row => row.label.mutual>0).length;
    return {viewer,scenario, n5:quality(ranked,ideal,5), n10:quality(ranked,ideal,10),
      forward:quality(ranked,ideal,10,'forward'), reverse:quality(ranked,ideal,10,'reverse'),
      precision: found/Math.max(1,top.length), recall: relevant ? found/relevant : null,
      top5:top.slice(0,5).map(row=>row.id), groups:new Set(top.map(row=>row.group)).size,
      newShown: top.filter(row=>row.scenario==='new').length };
  });
  const metrics = subset => Object.fromEntries(['n5','n10','forward','reverse','precision','recall','groups','newShown']
    .map(key => [key,avgKnown(subset.map(row=>row[key]))]));
  const ascending = [...exposure].sort((a,b)=>a-b);
  const total = sum(exposure);
  return { ...metrics(ranks), queries:ranks.length, labelled:ranks.filter(row=>row.n10!=null).length,
    rankMs:performance.now()-start, coverage:exposure.filter(Boolean).length/size,
    exposureGini: total ? sum(ascending.map((value,i)=>(2*i+1-size)*value))/(size*total) : null,
    scenarios: Object.fromEntries([...new Set(ranks.map(row=>row.scenario))].map(scenario => {
      const rows = ranks.filter(row=>row.scenario===scenario);
      return [scenario, {queries:rows.length,...metrics(rows)}];
    })), ranks };
}

export function selectConfiguration(worlds,model) {
  const candidates = [];
  for (const window of [[1,30],[7,45],[7,90],[30,90]]) {
    const pools = worlds.map(world=>queryPools(world,53,window,75));
    for (const cap of [0.10,0.20,0.35]) {
      const ndcg = mean(pools.map((queries,i)=>evaluate(queries,'trait_hybrid',model,cap,worlds[i].size).n10));
      candidates.push({window,cap,ndcg});
    }
  }
  return candidates.sort((a,b)=>b.ndcg-a.ndcg);
}

export function summarize(results) {
  return Object.fromEntries(algorithms.map(method=>{
    const rows = results.map(run=>run.methods[method]);
    const values = rows.map(row=>row.n10);
    return [method,{ ...Object.fromEntries(['n5','n10','forward','reverse','precision','recall','coverage','exposureGini','rankMs']
      .map(key=>[key,avgKnown(rows.map(row=>row[key]))])),
      n10Range:[Math.min(...values),Math.max(...values)], runs:rows.length }];
  }));
}

