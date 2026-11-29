import test from 'node:test';
import assert from 'node:assert/strict';
import { cases, groups, population } from '../experiments/dataset.js';
import { configs, nliHypothesis, scorePair, textPairs } from '../experiments/scoring.js';
import { eligibility } from '../src/recommendations/eligibility.js';
import { scoreReciprocal } from '../src/recommendations/scoring.js';

test('the experiment preserves baseline scores and shared eligibility', () => {
  const first = population(42, groups[0]);
  assert.deepEqual(first, population(42, groups[0]));
  assert.notDeepEqual(first, population(100, groups[0]));
  assert.equal(cases.length, 60);
  const now = new Date('2026-11-05T00:00:00Z');
  assert.ok(first.candidates.some(candidate => eligibility(first.viewer, candidate, { now }).reasons.includes('blocked')));
  const candidate = first.candidates[0];
  const baseline = scoreReciprocal(first.viewer, candidate).preferenceAlignmentScore;
  for (const config of Object.values(configs)) {
    assert.ok(Math.abs(scorePair(first.viewer, candidate, {}, config).reciprocal - baseline) < 1e-12);
  }
});

test('contradiction discounts only the corresponding direction', () => {
  const group = groups.find(item => item.id === 'complement');
  const { viewer, candidates } = population(42, group);
  const fixture = group.cases[1];
  assert.deepEqual(textPairs(fixture), [[group.desired, fixture.self], [fixture.candidateDesired, group.viewerSelf]]);
  const signals = { forward: { cosine: .9, logit: 3 }, reverse: { cosine: .9, logit: 3, nli: { contradiction: .99 } } };
  const c1 = scorePair(viewer, candidates[1], signals, configs.C1);
  const c2 = scorePair(viewer, candidates[1], signals, configs.C2);
  assert.equal(c1.forward.combined, c2.forward.combined);
  assert.ok(c2.reverse.combined < c1.reverse.combined);
  assert.ok(c2.reciprocal < c1.reciprocal);
  assert.equal(nliHypothesis('I want a partner who loves going to parties.'), 'I love going to parties.');
  assert.equal(nliHypothesis('Slow weekends at home.'), null);
});
