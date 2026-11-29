import { readFile, writeFile } from 'node:fs/promises';
import { groups, datasetHash, population } from './dataset.js';
import { hash } from './models.js';
import { configs, scorePair } from './scoring.js';
import { labelsFor } from './weight-labels.js';
import { blend, overlappingFeature, rankScores, rescore, weights } from './weight-scoring.js';
import { benchmarkWeights, isEligible } from './weight-benchmark.js';
import { renderWeightReport } from './weight-report.js';

const output = new URL('./results/', import.meta.url);
const id = process.argv[2] ?? '5d30f9b1-5ae2-416e-96b6-c3e0f2712912';
if (!/^[0-9a-f-]{36}$/u.test(id)) throw new Error('Supply the saved full run UUID');
const source = JSON.parse(await readFile(new URL(`${id}.json`, output), 'utf8'));
if (source.datasetHash !== datasetHash || source.seeds.length < 5) {
  throw new Error('The frozen run must have the current fixture hash and at least five population seeds');
}
const historical = source.results.filter(row => row.algorithm === 'B' && row.repetition === 0);
const indexes = new Map(historical.map(row => [`${row.seed}:${row.groupId}`, row]));
const development = historical.filter(row => row.seed === source.seeds[0] && row.split === 'dev');
const cosines = development.flatMap(row => row.judged.map(item => item.forward.rawCosine))
  .filter(Number.isFinite).sort((a, b) => a - b);
if (!cosines.length) throw new Error('No development embeddings found in source run');
const anchors = { low: cosines[Math.floor((cosines.length - 1) * .1)],
  high: cosines[Math.ceil((cosines.length - 1) * .9)] };
if (anchors.high <= anchors.low) throw new Error('Development cosine range is degenerate');
const strategies = [
  { id: 'original', method: 'global', anchors: null },
  { id: 'scaled', method: 'global', anchors },
  { id: 'category', method: 'category', anchors },
  { id: 'budget', method: 'budget', anchors },
];
const study = { sourceId: source.id, datasetHash, models: source.models, dtype: source.dtype,
  maxTokens: source.maxTokens, seeds: source.seeds, repeats: 3, anchors, weights,
  environment: source.environment, rows: [], instability: [], comparisons: 0, original: [] };
const rankMap = rows => new Map(rows.map((row, index) => [row.id, index + 1]));
for (const seed of study.seeds) {
  for (const group of groups) {
    const original = indexes.get(`${seed}:${group.id}`);
    if (!original) throw new Error(`Missing frozen group ${group.id} seed ${seed}`);
    const { viewer, candidates } = population(seed, group);
    const old = new Map(original.judged.map(item => [item.candidateId, item]));
    const pool = candidates.filter(candidate => isEligible(viewer, candidate)).map(candidate => {
      const frozen = old.get(candidate.id);
      const signals = frozen ? { forward: { cosine: frozen.forward.rawCosine }, reverse: { cosine: frozen.reverse.rawCosine } } : {};
      const originalScore = scorePair(viewer, candidate, signals, configs.B);
      if (frozen && Math.abs(originalScore.reciprocal - frozen.reciprocal) > 1e-12) throw new Error(`Source score mismatch for ${candidate.id}`);
      return { id: candidate.id, fixture: candidate.fixture, originalScore };
    });
    const historicalOrder = rankScores(pool, row => row.originalScore.reciprocal).map(row => row.id);
    if (JSON.stringify(historicalOrder) !== JSON.stringify(original.order)) throw new Error(`Source ranking mismatch for ${group.id}`);
    if (seed === study.seeds[0] && group.split === 'test' && group.scenario === 'paraphrase') study.original.push(original);
    const slot = overlappingFeature(group);
    const signature = new Map();
    for (let repetition = 0; repetition < study.repeats; repetition++) {
      for (const strategy of strategies) {
        for (const weight of weights) {
          const scored = pool.map(item => ({ id: item.id, fixture: item.fixture,
            ...rescore(item.originalScore, weight, strategy.method, strategy.anchors, slot) }));
          const forward = rankScores(scored, item => item.forward.score);
          const reverse = rankScores(scored, item => item.reverse.score);
          const reciprocal = rankScores(scored, item => item.reciprocal);
          const arithmetic = rankScores(scored, item => item.arithmetic);
          const key = `${strategy.id}:${weight}`;
          const digest = hash(JSON.stringify([forward, reverse, reciprocal, arithmetic].map(ranked =>
            ranked.map(item => [item.id, item.forward.score, item.reverse.score, item.reciprocal, item.arithmetic]))));
          if (repetition) {
            study.comparisons++;
            if (signature.get(key) !== digest) study.instability.push({ seed, group: group.id, key, repetition });
            continue;
          }
          signature.set(key, digest);
          const ranks = { forward: rankMap(forward), reverse: rankMap(reverse), reciprocal: rankMap(reciprocal), arithmetic: rankMap(arithmetic) };
          study.rows.push({ seed, group: group.id, split: group.split, slot, strategy: strategy.id, weight,
            eligible: scored.length, scorable: scored.filter(item => item.reciprocal != null).length,
            candidates: reciprocal.filter(item => item.fixture).map(({ fixture, ...item }) => ({
              ...item, label: labelsFor(fixture), ranks: Object.fromEntries(Object.entries(ranks).map(([k, map]) => {
                const score = k === 'forward' || k === 'reverse' ? item[k].score : item[k];
                return [k, score == null ? null : map.get(item.id)];
              })),
            })),
          });
        }
      }
    }
  }
}
// Compare how much one shared signal moves a score when both encodings move together.
const synthetic = value => {
  const components = [{ key: 'communication', score: value, weight: .2 },
    { key: 'other', score: .6, weight: .8 }];
  return { structured: .2 * value + .8 * .6, rawCosine: value, components };
};
study.duplication = Object.fromEntries(['global', 'category', 'budget'].map(method => [method,
  blend(synthetic(.8), .2, method, null, 'communication').score -
  blend(synthetic(.4), .2, method, null, 'communication').score]));
study.benchmark = await benchmarkWeights().catch(error => ({ error: error.message }));
await writeFile(new URL('WEIGHT_STUDY.json', output), JSON.stringify(study));
await writeFile(new URL('WEIGHT_STUDY.md', output), renderWeightReport(study, groups));
console.log(`Completed ${study.rows.length} configurations and ${study.comparisons} repeated comparisons. See experiments/results/WEIGHT_STUDY.md.`);
