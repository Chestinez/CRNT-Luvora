import { aggregate, scoreDirectional, scoreReciprocal } from './scoring.js';
import { cosine } from './semantic.js';
import { categoryWeights } from '../../experiments/hybrid-score.js';

const categoryOf = { goal: 'goal', communication: 'communication', planning: 'personality',
  sociability: 'personality', interests: 'interests' };
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const clamp = n => Math.max(0, Math.min(1, n));

function directional(viewer, candidate, features, vectors) {
  const baseline = scoreDirectional(viewer, candidate);
  const desired = (features.get(viewer.id) ?? []).filter(item => item.role === 'desired');
  const actual = (features.get(candidate.id) ?? []).filter(item => item.role === 'self');
  const details = [];
  for (const [category, weight] of Object.entries(categoryWeights)) {
    const original = baseline.components.filter(item => categoryOf[item.key] === category);
    const weights = original.reduce((sum, item) => sum + item.weight, 0);
    const questionnaire = weights ? original.reduce((sum, item) => sum + item.score * item.weight, 0) / weights : null;
    const stated = desired.filter(item => item.category === category);
    const observed = actual.filter(item => item.category === category);
    const matches = stated.flatMap(preference => {
      const fact = observed.find(item => item.feature_key === preference.feature_key);
      if (!fact) return [];
      const score = [fact.value, preference.value].includes('conditional') ? .5 : Number(fact.value === preference.value);
      return [{ featureKey: preference.feature_key, score }];
    });
    const confirmed = matches.length ? average(matches.map(item => item.score)) : null;
    const semanticValues = [];
    // Preserve explicit evidence even when the other person hasn't provided that feature.
    if (vectors && !stated.length && !observed.length) {
      for (const a of vectors.get(viewer.id) ?? []) for (const b of vectors.get(candidate.id) ?? []) {
        if (a.category !== category || b.category !== category || a.role !== 'desired' || b.role !== 'self') continue;
        const similarity = cosine(a.vector, b.vector);
        if (similarity != null) semanticValues.push(clamp(similarity));
      }
    }
    const semantic = semanticValues.length ? average(semanticValues) : null;
    const extra = confirmed ?? semantic;
    const score = questionnaire == null ? extra : extra == null ? questionnaire : .8 * questionnaire + .2 * extra;
    if (score != null) details.push({ category, weight, questionnaire, confirmed, semantic, matches, score });
  }
  const coverage = details.reduce((sum, item) => sum + item.weight, 0);
  if (!details.some(item => item.confirmed != null || item.semantic != null)) {
    return { score: baseline.score, coverage: baseline.coverage, details };
  }
  return { score: coverage ? details.reduce((sum, item) => sum + item.score * item.weight, 0) / coverage : null,
    coverage, details };
}

export function scoreOnboarding(viewer, candidate, features, vectors = null) {
  const forward = directional(viewer, candidate, features, vectors);
  const reverse = directional(candidate, viewer, features, vectors);
  const extra = [forward, reverse].some(side => side.details.some(item => item.confirmed != null || item.semantic != null));
  const baseline = scoreReciprocal(viewer, candidate);
  return { forward, reverse, baseline, usedAdditionalEvidence: extra,
    reciprocal: extra ? aggregate(forward.score, reverse.score) : baseline.preferenceAlignmentScore,
    coverage: extra ? (forward.coverage + reverse.coverage) / 2 : baseline.coverage };
}
