import { performance } from 'node:perf_hooks';
import { cases, groups, population } from './dataset.js';
import { createInference } from './models.js';
import { configs, scorePair } from './scoring.js';
import { rankScores } from './weight-scoring.js';
import { eligibility } from '../src/recommendations/eligibility.js';
import { cosine } from '../src/recommendations/semantic.js';

export const asOf = new Date('2026-11-05T00:00:00Z');
export const isEligible = (viewer, candidate) => eligibility(viewer, candidate, { now: asOf }).eligible;

export async function benchmarkWeights() {
  const engine = await createInference(['embedding', 'cross']);
  try {
    if (!engine.available('embedding') || !engine.available('cross')) return { unavailable: engine.unavailable };
    const group = groups.find(item => item.id === 'talk');
    const { viewer, candidates } = population(42, group);
    const corpus = [...new Set(cases.map(fixture => fixture.self).filter(Boolean))];
    const workload = new Map(candidates.map((candidate, i) => {
      const a = corpus[i % corpus.length];
      const b = corpus[(i + Math.floor(i / corpus.length) + 1) % corpus.length];
      return [candidate.id, [[group.desired, `${a} ${b}`], [`I value listening. ${b} ${a}`, group.viewerSelf]]];
    }));
    const text = [...new Set([...workload.values()].flat(2))];
    const embeddingStart = performance.now();
    const embeddings = await engine.run('embedding', text.map(value => [value]), { fresh: true });
    const offlineEmbeddingMs = performance.now() - embeddingStart;
    const vectors = new Map(text.map((value, i) => [value, embeddings[i]]));
    const samples = [];
    for (let repeat = -1; repeat < 5; repeat++) {
      const methods = ['A', 'B', 'C cached', 'C uncached'];
      for (let offset = 0; offset < methods.length; offset++) {
        const method = methods[(offset + Math.max(0, repeat)) % methods.length];
        const start = performance.now();
        const pool = candidates.filter(candidate => isEligible(viewer, candidate));
        const pairs = method === 'A' ? [] : pool.flatMap(candidate => workload.get(candidate.id));
        const cross = method.startsWith('C') ? await engine.run('cross', pairs, { fresh: method === 'C uncached' }) : null;
        const ranked = rankScores(pool.map((candidate, i) => {
          const signals = method === 'A' ? {} : Object.fromEntries(['forward', 'reverse'].map((direction, j) => {
            const [left, right] = pairs[i * 2 + j];
            return [direction, { cosine: cosine(vectors.get(left), vectors.get(right)), logit: cross?.[i * 2 + j] }];
          }));
          const config = cross ? configs.C1 : configs[method];
          return { id: candidate.id, ...scorePair(viewer, candidate, signals, config) };
        }), item => item.reciprocal);
        const ms = performance.now() - start;
        if (repeat >= 0) samples.push({ method, repeat, ms, candidates: ranked.length,
          inferred: cross ? engine.stats.at(-1).inferred : 0, cacheHits: cross ? engine.stats.at(-1).cacheHits : 0,
          order: ranked.map(item => item.id) });
      }
    }
    return { offlineEmbeddingMs, textCount: text.length, modelLoadMs: engine.loadMs, samples };
  } finally {
    await engine.dispose();
  }
}
