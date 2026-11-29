import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { cards, fixtureHash, hybridPopulation } from './hybrid-dataset.js';
import { createInference, specs, version } from './models.js';
import { nliHypothesis } from './scoring.js';

const engine = await createInference(['cross', 'nli']);
try {
  if (!engine.available('cross')) throw new Error('Existing Cross-Encoder is unavailable');
  const pairMap = new Map();
  for (const card of cards) {
    const { viewer, candidates } = hybridPopulation(42, card);
    for (const candidate of candidates.slice(0, 3)) for (const [a, b] of [[viewer, candidate], [candidate, viewer]]) {
      if (a.desired?.text && b.self?.text) pairMap.set(`${a.desired.id}|${b.self.id}`, [a.desired.text, b.self.text]);
    }
  }
  const pairs = [...pairMap], start = performance.now();
  const logits = await engine.run('cross', pairs.map(([, value]) => value));
  const results = Object.fromEntries(pairs.map(([key], i) => [key, { logit: logits[i] }]));
  if (engine.available('nli')) {
    const supported = pairs.flatMap(([key, [desired, actual]]) => {
      const hypothesis = nliHypothesis(desired);
      return hypothesis ? [{ key, input: [actual, hypothesis] }] : [];
    });
    const outcomes = await engine.run('nli', supported.map(item => item.input));
    supported.forEach(({ key }, i) => { results[key].nli = outcomes[i]; });
  }
  await writeFile(new URL('./results/HYBRID_V2_cross.json', import.meta.url), JSON.stringify({
    fixtureHash, results, specs: { cross: specs.cross, nli: specs.nli },
    version: version('cross'), nliVersion: version('nli'), nliAvailable: engine.available('nli'),
    loadMs: engine.loadMs, executionMs: performance.now() - start, stats: engine.stats,
  }));
  console.log(`${pairs.length} pair comparisons, ${Object.values(results).filter(row => row.nli).length} NLI results`);
} finally {
  await engine.dispose();
}
