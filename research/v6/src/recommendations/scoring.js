export const DEFAULT_WEIGHTS = Object.freeze({goal: 0.3, sociability: 0.25, communication: 0.2, planning: 0.15, interests: 0.1});
const clamp = x => Math.max(0, Math.min(1, x));

export function rangeScore(value, min, max, tolerance = 15) {
  if (value == null || min == null || max == null) return null;
  return clamp(1 - Math.max(min - value, value - max, 0) / tolerance);
}

export function jaccard(a = [], b = []) {
  const left = new Set(a), right = new Set(b);
  const union = new Set([...left, ...right]);
  return union.size ? [...left].filter(x => right.has(x)).length / union.size : null;
}

/** Input: a viewer and a candidate. Output: 0..1 alignment and feature evidence.
 * Formula: sum(available feature score × weight) / sum(available weights).
 * Unknown values are omitted, not assigned zero. This is a preference heuristic.
 * Example: two available features scoring 1 and .5 at equal weight yield .75.
 */
export function scoreDirectional(viewer, candidate, weights = DEFAULT_WEIGHTS) {
  const components = [];
  const add = (key, score) => {
    if (score != null && Number.isFinite(score) && weights[key] > 0)
      components.push({key, score: clamp(score), weight: weights[key]});
  };
  const goals = viewer.preferences?.goals || [];
  add('goal', goals.length ? Number(goals.includes(candidate.relationshipGoal)) : null);
  for (const key of ['sociability','communication','planning']) {
    const desired = viewer.desiredTraits?.[key], actual = candidate.traits?.[key];
    add(key, desired == null || actual == null ? null : clamp(1 - Math.abs(desired - actual) / 100));
  }
  add('interests', viewer.preferences?.sharedInterests ? jaccard(viewer.interests, candidate.interests) : null);
  const applicable = Object.values(weights).reduce((a,b) => a+b, 0);
  const available = components.reduce((a,c) => a+c.weight, 0);
  return {score: available ? components.reduce((a,c) => a+c.score*c.weight, 0)/available : null,
    coverage: applicable ? available/applicable : 0, components};
}

export function aggregate(a, b, method = 'harmonic') {
  if (a == null || b == null) return null;
  if (method === 'arithmetic') return (a+b)/2;
  if (method === 'geometric') return Math.sqrt(a*b);
  if (method === 'minimum') return Math.min(a,b);
  if (method !== 'harmonic') throw new Error('Unknown aggregation method');
  return a+b ? 2*a*b/(a+b) : 0;
}

export function scoreReciprocal(viewer, candidate, weights = DEFAULT_WEIGHTS) {
  const forward = scoreDirectional(viewer,candidate,weights);
  const reverse = scoreDirectional(candidate,viewer,weights);
  const score = aggregate(forward.score, reverse.score);
  return {preferenceAlignmentScore: score, viewerToCandidate: forward, candidateToViewer: reverse,
    coverage: (forward.coverage+reverse.coverage)/2, algorithmVersion: 'structured-v1'};
}
