import { randomUUID } from 'node:crypto';
import { cpus, totalmem } from 'node:os';
import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { cases, groups, datasetHash, population } from './dataset.js';
import { createInference, specs, dtype, maxTokens } from './models.js';
import { configs, nliHypothesis, scorePair, textPairs } from './scoring.js';
import { cosine } from '../src/recommendations/semantic.js';
import { eligibility } from '../src/recommendations/eligibility.js';
import { metrics, report } from './report.js';

const preset = process.argv[2] ?? 'quick';
if (!['quick', 'full', 'benchmark'].includes(preset)) throw new Error('Unknown experiment preset');
const seeds = preset === 'quick' ? [42] : [42, 100, 2026, 7341, 9999];
const repeats = preset === 'quick' ? 1 : 3;
const batchSize = Number(process.env.EXPERIMENT_BATCH_SIZE ?? 8);
const output = new URL('./results/', import.meta.url);
await mkdir(output, { recursive: true });
const run = { id: randomUUID(), preset, datasetHash, seeds, repeats, batchSize, models: specs, configs,
  dtype, maxTokens, environment: { node: process.version, platform: process.platform, cpu: cpus()[0]?.model,
    logicalCores: cpus().length, memoryBytes: totalmem(), device: 'cpu' }, results: [], benchmarks: [],
  timestamp: new Date().toISOString(), unavailable: {} };
const keys = ['embedding', 'cross', ...(process.env.EXPERIMENT_NLI === '0' ? [] : ['nli'])];
let engine;
try {
  engine = await createInference(keys, batchSize);
  Object.assign(run.unavailable, engine.unavailable);
  if (!keys.includes('nli')) run.unavailable.nli = 'Disabled by EXPERIMENT_NLI=0';
} catch (error) {
  run.unavailable.runtime = error.message;
}
const selected = ['A'];
if (engine?.available('embedding')) {
  selected.push('B');
  if (engine.available('cross')) {
    selected.push('C1');
    if (engine.available('nli')) selected.push('C2');
  }
}
const pairs = cases.flatMap(fixture => textPairs(fixture).map(([desired, self], i) => ({
  id: fixture.id, direction: i === 0 ? 'forward' : 'reverse', desired, self, hypothesis: nliHypothesis(desired),
}))).filter(pair => pair.desired && pair.self);

async function modelSignals(fresh) {
  const signals = new Map(cases.map(item => [item.id, { forward: {}, reverse: {} }]));
  if (!selected.includes('B')) return signals;
  const embeddings = await engine.run('embedding', pairs.flatMap(pair => [[pair.desired], [pair.self]]), { fresh });
  const logits = selected.includes('C1') ? await engine.run('cross', pairs.map(pair => [pair.desired, pair.self]), { fresh }) : [];
  for (const [i, pair] of pairs.entries()) {
    signals.get(pair.id)[pair.direction] = { cosine: cosine(embeddings[i * 2], embeddings[i * 2 + 1]), logit: logits[i] };
  }
  if (selected.includes('C2')) {
    const supported = pairs.filter(pair => pair.hypothesis);
    const outcomes = await engine.run('nli', supported.map(pair => [pair.self, pair.hypothesis]), { fresh });
    supported.forEach((pair, i) => { signals.get(pair.id)[pair.direction].nli = outcomes[i]; });
  }
  return signals;
}

const rank = (viewer, candidates, signals, config) => candidates.map(candidate => ({
  candidateId: candidate.id, fixture: candidate.fixture, candidateTraits: candidate.traits,
  ...scorePair(viewer, candidate, signals.get(candidate.id), config),
})).sort((a, b) => (b.reciprocal ?? -1) - (a.reciprocal ?? -1) || a.candidateId.localeCompare(b.candidateId));
const date = new Date('2026-11-05T00:00:00Z');
const eligible = (viewer, candidates) => candidates.filter(candidate => eligibility(viewer, candidate, { now: date }).eligible);
let signals;
try {
  for (let repetition = 0; repetition < repeats; repetition++) {
    console.log(`Scoring round ${repetition + 1}/${repeats}: ${selected.join(', ')}`);
    signals = await modelSignals(repetition > 0);
    for (const seed of repetition === 0 ? seeds : [seeds[0]]) {
      for (const group of groups) {
        const { viewer, candidates } = population(seed, group);
        const pool = eligible(viewer, candidates);
        for (const algorithm of selected) {
          const ranked = rank(viewer, pool, signals, configs[algorithm]);
          const judged = ranked.flatMap((item, index) => item.fixture ? [{ ...item, rank: index + 1 }] : []);
          run.results.push({ algorithm, repetition, seed, groupId: group.id, split: group.split, scenario: group.scenario,
            eligibleCount: pool.length, order: ranked.map(item => item.candidateId), viewerTraits: viewer.traits,
            viewerDesiredTraits: viewer.desiredTraits, judged });
        }
      }
    }
  }
  run.weightSweep = selected.includes('B') ? [0, .1, .2, .4, .5].flatMap(semanticWeight =>
    groups.filter(group => group.split === 'test').map(group => {
      const { viewer, candidates } = population(seeds[0], group);
      const ranked = rank(viewer, eligible(viewer, candidates), signals, { ...configs.B, semanticWeight });
      return { semanticWeight, groupId: group.id, top10: ranked.slice(0, 10).map(item => item.candidateId),
        judged: ranked.flatMap((item, i) => item.fixture ? [{ ...item, rank: i + 1 }] : []) };
    })) : [];
  for (const size of preset === 'quick' ? [120] : [120, 1000, 10000]) {
    const { viewer, candidates } = population(seeds[0], groups[0], size);
    for (let sample = 0; sample < 5; sample++) {
      for (let i = 0; i < selected.length; i++) {
        const algorithm = selected[(i + sample) % selected.length];
        // Text signals are precomputed. Model inference is measured separately, never extrapolated as observed latency.
        const start = performance.now();
        const pool = eligible(viewer, candidates);
        rank(viewer, pool, signals, configs[algorithm]);
        run.benchmarks.push({ algorithm, population: size, eligibleCount: pool.length, textCandidates: groups[0].cases.length,
          ms: performance.now() - start, rssBytes: process.memoryUsage().rss });
      }
    }
  }
  if (engine?.available('cross')) {
    const warmSample = pairs.slice(0, 24).map(pair => [pair.desired, pair.self]);
    for (let i = 0; i < 5; i++) await engine.run('cross', warmSample, { fresh: true, workload: 'warm sample' });
    await engine.run('cross', pairs.map(pair => [pair.desired, pair.self]));
    if (preset !== 'quick') {
      const corpus = [...new Set(pairs.map(pair => pair.self))];
      const viewer = groups[4];
      // Combine real fixture sentences into distinct, unlabelled workload inputs.
      const workload = Array.from({ length: 119 }, (_, i) => {
        const a = corpus[i % corpus.length], b = corpus[(i + Math.floor(i / corpus.length) + 1) % corpus.length];
        return [[viewer.desired, `${a} ${b}`], [`I want a partner who likes music. ${b} ${a}`, viewer.viewerSelf]];
      });
      await engine.run('cross', workload.flat(), { fresh: true, workload: '119 text candidates, both directions' });
      await engine.run('cross', workload.slice(0, 10).flat(), { fresh: true, workload: '10 text candidates, both directions' });
    }
  }
} catch (error) {
  run.error = error.stack;
  process.exitCode = 1;
} finally {
  run.loadMs = engine?.loadMs ?? {};
  run.inference = engine?.stats ?? [];
  run.metrics = metrics(run);
  await engine?.dispose();
  await writeFile(new URL(`${run.id}.json`, output), JSON.stringify(run, null, 2));
  await writeFile(new URL('latest.json', output), JSON.stringify(run));
  await report(run, output);
  console.log(`Run ${run.id} saved to experiments/results`);
}
