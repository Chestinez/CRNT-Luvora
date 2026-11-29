import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { cpus, totalmem } from 'node:os';
import { cards, fixtureHash, hybridPopulation, sections } from './hybrid-dataset.js';
import { simulatedReview } from './hybrid-extract.js';
import { models, modelVersion } from './hybrid-models.js';
import { hybridPair, modelFor, semanticPair } from './hybrid-score.js';
import { eligibility } from '../src/recommendations/eligibility.js';
import { renderHybridReport } from './hybrid-report.js';
import { version } from './models.js';

const folder = new URL('./results/', import.meta.url);
const inference = {}, unavailable = {};
for (const key of Object.keys(models)) {
  try {
    const saved = JSON.parse(await readFile(new URL(`HYBRID_V2_${key}.json`, folder), 'utf8'));
    if (saved.fixtureHash !== fixtureHash || saved.version !== modelVersion(key)) throw new Error('Fixture or model version changed');
    inference[key] = saved;
  } catch (error) {
    unavailable[key] = error.message;
  }
}
const seeds = [42, 100, 2026, 7341, 9999];
const methods = ['A', 'category-structured'];
if (inference.mini) methods.push('B', 'category-only');
if (inference.bge) methods.push('category-bge');
if (inference.e5) methods.push('category-e5');
if (inference.mini) {
  try {
    const saved = JSON.parse(await readFile(new URL('HYBRID_V2_cross.json', folder), 'utf8'));
    if (saved.fixtureHash !== fixtureHash || saved.version !== version('cross') ||
      saved.nliVersion !== version('nli')) throw new Error('Fixture or model version changed');
    inference.cross = saved;
    methods.push('C1');
    if (saved.nliAvailable) methods.push('C2');
  } catch (error) { unavailable.cross = error.message; }
}
if (inference.qwen) methods.push('D', 'D-raw', 'extraction-only');
for (const method of ['E1', 'E2', 'E3', 'E1-shared']) {
  if (inference.qwen && inference[modelFor[method]]) methods.push(method);
}
methods.push('D-reference');
const descriptions = new Map(sections.map(section => [section.id, section]));
const diagnostic = await readFile(new URL('HYBRID_V2_diagnostic.json', folder), 'utf8')
  .then(JSON.parse).then(saved => saved.fixtureHash === fixtureHash && saved.version === modelVersion('qwen') ? saved.rows : null)
  .catch(error => { if (error.code === 'ENOENT') return null; throw error; });
const extraction = (inference.qwen?.results ?? []).map(item => {
  const section = descriptions.get(item.id);
  return { ...item, section, review: simulatedReview(section, item.suggestion) };
});
const accepted = new Map(extraction.flatMap(item => item.review.feature ? [[item.id, item.review.feature]] : []));
const raw = new Map(extraction.flatMap(item => item.suggestion ? [[item.id, item.suggestion]] : []));
const reference = new Map(sections.flatMap(section => section.reference ? [[section.id, {
  ...section.reference, featureKey: section.topic,
}]] : []));
const featureSet = method => method === 'D-raw' ? raw : method === 'D-reference' ? reference :
  ['A', 'B', 'C1', 'C2'].includes(method) || method.startsWith('category-') ? null : accepted;
const records = [], repetition = [], semantic = [], runtime = [];
const date = new Date('2026-11-05T00:00:00Z');
const order = rows => rows.sort((a, b) => (b.reciprocal ?? -1) - (a.reciprocal ?? -1) || a.id.localeCompare(b.id));

for (const seed of seeds) {
  for (const card of cards) {
    const { viewer, candidates } = hybridPopulation(seed, card);
    const pool = candidates.filter(candidate => eligibility(viewer, candidate, { now: date }).eligible);
    if (pool.length !== 3 || pool.some(candidate => candidate.mutualLabel == null)) throw new Error('Unexpected eligibility pool');
    for (const method of methods) {
      const vectors = inference[['B', 'C1', 'C2'].includes(method) ? 'mini' : modelFor[method]]?.results;
      const features = featureSet(method);
      const evaluate = () => order(pool.map(candidate => ({ id: candidate.id, forwardLabel: candidate.forwardLabel,
        mutualLabel: candidate.mutualLabel, self: candidate.self, desired: candidate.desired,
        ...hybridPair(viewer, candidate, method, features, vectors,
          { pairSignals: method.startsWith('C') ? inference.cross?.results : null }) })));
      const start = performance.now();
      const rows = evaluate();
      runtime.push({ method, ms: performance.now() - start, candidates: pool.length });
      records.push({ seed, query: card.id, split: card.split, topic: card.topic, category: card.category, method,
        viewer: { self: viewer.self, desired: viewer.desired }, rows });
      for (let repeat = 2; repeat <= 3; repeat++) {
        repetition.push({ seed, query: card.id, method, repeat, identical: JSON.stringify(rows) === JSON.stringify(evaluate()) });
      }
    }
    if (seed !== seeds[0]) continue;
    for (const model of ['mini', 'bge', 'e5']) {
      if (!inference[model]) continue;
      const results = pool.map(candidate => ({ id: candidate.id, label: candidate.forwardLabel,
        reverseLabel: candidate.id === 'one-sided' ? 0 : 2, text: candidate.self.text,
        cosine: semanticPair(viewer, candidate, inference[model].results),
        reverse: semanticPair(candidate, viewer, inference[model].results) }));
      semantic.push({ model, query: card.id, split: card.split, topic: card.topic, category: card.category,
        desired: card.desired.text, rows: results });
    }
  }
}
const artifact = { fixtureHash, models, unavailable, seeds, methods, extraction, semantic, records, repetition, runtime, diagnostic,
  environment: { node: process.version, cpu: cpus()[0]?.model, memory: totalmem() },
  preprocessing: Object.fromEntries(Object.entries(inference).map(([key, { results, repeatRuns, ...metadata }]) =>
    [key, { ...metadata, entries: Object.keys(results).length,
      ...(repeatRuns ? { repeatRuns } : key === 'cross' ? {} : { vectorBytesFloat32: Object.keys(results).length * 384 * 4 }) }])),
};
const { report, metrics } = renderHybridReport(artifact);
artifact.metrics = metrics;
await writeFile(new URL('HYBRID_V2.json', folder), JSON.stringify(artifact));
await writeFile(new URL('HYBRID_V2_REPORT.md', folder), report);
console.log(`${methods.join(', ')} · ${records.length} query runs · ${repetition.length} repeat checks`);
