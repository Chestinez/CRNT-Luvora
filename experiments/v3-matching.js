import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import { hybridPopulation, cards } from './hybrid-dataset.js';
import { loadHybridModel, embedHybrid } from './hybrid-models.js';
import { createInference, specs } from './models.js';
import { nliHypothesis, scorePair, configs } from './scoring.js';
import { stagedSuggestions } from '../src/profile-model.js';
import { ruleSuggestions, topics } from '../src/profile-understanding.js';
import { scoreOnboarding } from '../src/recommendations/onboarding-score.js';
import { eligibility } from '../src/recommendations/eligibility.js';
import { cosine } from '../src/recommendations/semantic.js';

// Controlled reciprocal contrasts. Each desired sentence independently says what the writer wants.
// Candidate roles are designed to satisfy both, one, or neither direction, regardless of nuisance traits.
const bank = [
  ['hiking', 'I want someone who loves hiking.', 'I hike every weekend.', 'I dislike hiking.', 'I want someone who dislikes hiking.'],
  ['clubbing', 'I prefer someone who dislikes clubbing.', 'I hate clubbing.', 'I love clubbing.', 'I want someone who loves clubbing.', 'no'],
  ['quiet_evenings', 'I want a partner who enjoys quiet evenings.', 'I love quiet evenings.', 'I dislike quiet evenings.', 'I want someone who dislikes quiet evenings.'],
  ['outgoing', 'I want someone outgoing.', 'I am outgoing and I like being sociable.', "I'm a very quiet person.", 'I want someone who dislikes outgoing people.'],
  ['travel', 'I want somebody who loves travelling.', 'I enjoy travelling abroad.', 'I refuse to travel abroad.', 'I want someone who dislikes travel.'],
  ['spontaneous_outings', 'I like someone who enjoys spontaneous outings.', 'I enjoy spontaneous outings.', 'I dislike spontaneous outings.', 'I want someone who dislikes spontaneous outings.'],
  ['dogs', 'I want a partner who wants a dog.', 'I love living with dogs.', "I don't want to live with a dog.", 'I want someone who wants a dog-free home.'],
  ['open_communication', 'I prefer someone who communicates openly.', 'I like talking about feelings.', 'I never talk about feelings.', 'I want someone who avoids talking about feelings.'],
];
const samples = bank.flatMap(([key, desire, self, opposed, reverseConflict, positive = 'yes'], i) => {
  const opposite = positive === 'yes' ? 'no' : 'yes';
  return [[desire, 'desired', positive], [self, 'self', positive], [opposed, 'self', opposite], [reverseConflict, 'desired', opposite]]
    .map(([text, role, value], j) => ({ id: `${i}:${j}`, key, category: topics[key].category, text, role, value }));
});
const toFact = row => ({ feature_key: row.featureKey ?? row.key, role: row.role, value: row.value, category: row.category });
const raw = new Map(), reviewed = new Map(), vectors = {}, preprocessing = {};
const qwen = await loadHybridModel('qwen');
try {
  const start = performance.now();
  for (const [i, row] of samples.entries()) {
    raw.set(row.id, (await stagedSuggestions(row.text, row.role, qwen, 'contrast')).suggestions.map(toFact));
    const proposal = ruleSuggestions(row.text, row.role).find(item => item.featureKey === row.key && item.role === row.role);
    reviewed.set(row.id, proposal ? [toFact(row)] : []);
    if ((i + 1) % 8 === 0) console.log(`V3 match extraction ${i + 1}/${samples.length}`);
  }
  preprocessing.qwen = performance.now() - start;
} finally { await qwen.close(); }
for (const name of ['mini','bge','e5']) {
  const engine = await loadHybridModel(name);
  try {
    const start = performance.now();
    const output = await embedHybrid(engine, name, samples);
    vectors[name] = new Map(samples.map((row, i) => [row.id, { category: row.category, role: row.role, vector: output[i] }]));
    preprocessing[name] = performance.now() - start;
  } finally { await engine.close(); }
}
const cross = await createInference(['cross', 'nli']);
const comparisons = new Map();
for (let i = 0; i < bank.length; i++) for (const [a, b] of [[0,1],[0,2],[3,1]]) {
  comparisons.set(`${i}:${a}:${b}`, [samples[i * 4 + a].text, samples[i * 4 + b].text]);
}
const signals = new Map();
try {
  const rows = [...comparisons];
  const logits = await cross.run('cross', rows.map(([, pair]) => pair));
  rows.forEach(([key], i) => signals.set(key, { logit: logits[i] }));
  const supported = rows.flatMap(([key, [desired, self]]) => {
    const hypothesis = nliHypothesis(desired);
    return hypothesis ? [[key, [self, hypothesis]]] : [];
  });
  const nli = await cross.run('nli', supported.map(([, pair]) => pair));
  supported.forEach(([key], i) => { signals.get(key).nli = nli[i]; });
  preprocessing.cross = cross.stats;
} finally { await cross.dispose(); }

const seeds = [42, 100, 2026, 7341, 9999], rows = [], repeats = [];
const methods = ['A','B','C1','C2','D-raw','D','D-reference','E2','E3'];
for (const seed of seeds) for (let i = 0; i < bank.length; i++) {
  const { viewer, candidates } = hybridPopulation(seed, cards[i + 24]);
  const pool = candidates.filter(item => eligibility(viewer, item, { now: new Date('2026-11-06') }).eligible);
  for (const method of methods) {
    function rank() {
      return pool.map((candidate, j) => {
        // Reuse one profile topic in both directions to isolate an authored mutual-vs-one-sided contrast.
        const forwardSelf = j === 1 ? 2 : 1, reverseDesired = j === 2 ? 3 : 0;
        const lookup = offsets => offsets.map(offset => `${i}:${offset}`);
        const a = lookup([0,1]), b = lookup([forwardSelf, reverseDesired]);
        if (method in configs) {
          const compare = (x, y) => ({ cosine: cosine(vectors.mini.get(`${i}:${x}`).vector, vectors.mini.get(`${i}:${y}`).vector),
            ...signals.get(`${i}:${x}:${y}`) });
          const result = scorePair(viewer, candidate, { forward: compare(0, forwardSelf), reverse: compare(reverseDesired, 1) }, configs[method]);
          return { id: candidate.id, forward: result.forward.combined, reverse: result.reverse.combined,
            reciprocal: result.reciprocal, coverage: result.coverage, forwardLabel: j === 1 ? 0 : 2, mutualLabel: j === 0 ? 2 : 0 };
        }
        const featureMap = method === 'D-raw' ? raw : method === 'D-reference' ?
          new Map(samples.map(row => [row.id, [toFact(row)]])) : reviewed;
        const features = new Map([[viewer.id, a.flatMap(id => featureMap.get(id))], [candidate.id, b.flatMap(id => featureMap.get(id))]]);
        const embedding = method === 'E2' ? vectors.bge : method === 'E3' ? vectors.e5 : null;
        const evidence = embedding ? new Map([[viewer.id, a.map(id => embedding.get(id))], [candidate.id, b.map(id => embedding.get(id))]]) : null;
        const result = scoreOnboarding(viewer, candidate, features, evidence);
        return { id: candidate.id, forward: result.forward.score, reverse: result.reverse.score,
          reciprocal: result.reciprocal, coverage: result.coverage, forwardLabel: j === 1 ? 0 : 2, mutualLabel: j === 0 ? 2 : 0,
          evidence: { forward: result.forward.details, reverse: result.reverse.details } };
      }).sort((a, b) => (b.reciprocal ?? -1) - (a.reciprocal ?? -1) || a.id.localeCompare(b.id));
    }
    const start = performance.now();
    const ranked = rank();
    rows.push({ method, seed, topic: bank[i][0], ranked, ms: performance.now() - start });
    for (let n = 2; n <= 3; n++) repeats.push(JSON.stringify(ranked) === JSON.stringify(rank()));
  }
}
function ndcg(ranked) {
  const position = ranked.findIndex(item => item.mutualLabel === 2);
  const score = ranked[position].reciprocal;
  const tied = ranked.map((item, i) => item.reciprocal === score ? 1 / Math.log2(i + 2) : null).filter(value => value != null);
  return tied.reduce((a, b) => a + b, 0) / tied.length;
}
const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;
const metrics = Object.fromEntries(methods.map(method => {
  const run = rows.filter(row => row.method === method);
  const perSeed = seeds.map(seed => mean(run.filter(row => row.seed === seed).map(row => ndcg(row.ranked))));
  return [method, { ndcg: mean(perSeed), perSeed, coverage: mean(run.flatMap(row => row.ranked.map(item => item.coverage))),
    failures: run.filter(row => ndcg(row.ranked) < 1).map(row => ({ topic: row.topic, seed: row.seed, first: row.ranked[0].id })),
    forwardWins: run.reduce((total, row) => total + row.ranked.filter(item => item.forwardLabel === 2 &&
      item.forward > row.ranked.find(other => other.forwardLabel === 0).forward).length, 0) }];
}));
await writeFile(new URL('./results/V3_HYBRID.json', import.meta.url), JSON.stringify({ seeds, samples, metrics, rows, repeats,
  raw: Object.fromEntries(raw), reviewed: Object.fromEntries(reviewed), preprocessing, models: specs }));
console.log(JSON.stringify(Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, value.ndcg]))));
