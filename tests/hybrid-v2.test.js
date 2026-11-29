import test from 'node:test';
import assert from 'node:assert/strict';
import { cards, hybridPopulation, sections } from '../experiments/hybrid-dataset.js';
import { parseExtraction, simulatedReview } from '../experiments/hybrid-extract.js';
import { hybridPair } from '../experiments/hybrid-score.js';
import { eligibility } from '../src/recommendations/eligibility.js';
import { formatEmbedding } from '../experiments/hybrid-models.js';

test('independent review corrects value and rejects unsupported or wrong-subject suggestions', () => {
  const section = cards[0].desired;
  assert.equal(simulatedReview(section, parseExtraction(section, '5').suggestion).feature.value, 'yes');
  assert.equal(simulatedReview(section, parseExtraction(section, '1').suggestion).status, 'rejected');
  const unknown = sections.find(item => item.id === 'control-0');
  assert.equal(simulatedReview(unknown, parseExtraction(unknown, '2').suggestion).feature, null);
  assert.equal(parseExtraction(section, 'not a digit').valid, false);
  assert.equal(parseExtraction(section, '0').suggestion, null);
});

test('hybrid scoring suppresses duplicate text evidence and keeps eligible profiles with missing text', () => {
  const card = cards.find(item => item.topic === 'living together');
  const { viewer, candidates } = hybridPopulation(42, card);
  const pool = candidates.filter(candidate => eligibility(viewer, candidate, { now: new Date('2026-11-05') }).eligible);
  assert.equal(pool.length, 3);
  const candidate = pool[0];
  const features = new Map([viewer.desired, viewer.self, candidate.desired, candidate.self]
    .map(item => [item.id, { ...item.reference, featureKey: item.topic }]));
  const vectors = Object.fromEntries([...features.keys()].map(id => [id, [1, 0]]));
  const d = hybridPair(viewer, candidate, 'D', features);
  const e = hybridPair(viewer, candidate, 'E1', features, vectors);
  assert.equal(e.reciprocal, d.reciprocal);
  assert.equal(e.forward.breakdown.some(item => item.semanticUsed), false);
  assert.ok(Number.isFinite(hybridPair(viewer, pool[2], 'E1', features, vectors).reciprocal));
  assert.equal(formatEmbedding('e5', 'desired', 'text'), 'query: text');
  assert.equal(formatEmbedding('e5', 'self', 'text'), 'passage: text');
});
