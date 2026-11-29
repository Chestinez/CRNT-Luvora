import { aggregate, scoreDirectional } from '../src/recommendations/scoring.js';
import { scorePair, configs } from './scoring.js';
import { cosine } from '../src/recommendations/semantic.js';

export const categoryWeights = { goal: .25, values: .20, communication: .20, personality: .15, lifestyle: .10, interests: .05, humour: .05 };
const structureCategory = { goal: 'goal', sociability: 'personality', planning: 'personality', communication: 'communication', interests: 'interests' };
export const modelFor = { E1: 'mini', E2: 'bge', E3: 'e5', 'E1-shared': 'mini',
  'category-only': 'mini', 'category-bge': 'bge', 'category-e5': 'e5' };
const clamp = x => Math.max(0, Math.min(1, x));
export function semanticPair(viewer, candidate, vectors) {
  if (!vectors || !viewer.desired || !candidate.self || viewer.desired.topic !== candidate.self.topic ||
    viewer.desired.category !== candidate.self.category) return null;
  const a = vectors[viewer.desired.id], b = vectors[candidate.self.id];
  return a && b ? cosine(a, b) : null;
}
function featurePair(viewer, candidate, features) {
  const a = features?.get(viewer.desired?.id), b = features?.get(candidate.self?.id);
  if (!a || !b || a.role !== 'desired' || b.role !== 'self' || a.featureKey !== b.featureKey) return null;
  if (a.value === 'conditional' || b.value === 'conditional') return .5;
  return Number(a.value === b.value);
}

function direction(viewer, candidate, features, vectors, config) {
  const baseline = scoreDirectional(viewer, candidate);
  const textCategory = viewer.desired?.category;
  const reviewed = featurePair(viewer, candidate, features);
  const rawCosine = semanticPair(viewer, candidate, vectors);
  const semantic = rawCosine == null ? null : clamp(rawCosine);
  const breakdown = [];
  for (const [category, weight] of Object.entries(config.categoryWeights ?? categoryWeights)) {
    const structure = config.extractedOnly ? [] : baseline.components.filter(item => structureCategory[item.key] === category);
    const total = structure.reduce((sum, item) => sum + item.weight, 0);
    const questionnaire = total ? structure.reduce((sum, item) => sum + item.score * item.weight, 0) / total : null;
    // The existing questionnaire already owns this exact commitment feature.
    const duplicateQuestionnaire = questionnaire != null && viewer.desired?.topic === 'long-term commitment';
    const extracted = textCategory === category && !duplicateQuestionnaire ? reviewed : null;
    const embedded = textCategory === category && !duplicateQuestionnaire ? semantic : null;
    const share = config.share ?? 0;
    const text = extracted == null ? embedded : embedded == null ? extracted : (1 - share) * extracted + share * embedded;
    const score = questionnaire == null ? text : text == null ? questionnaire : .8 * questionnaire + .2 * text;
    if (score != null) breakdown.push({ category, weight, score, questionnaire, extracted, semantic: embedded,
      semanticUsed: embedded != null && (extracted == null || share > 0) });
  }
  const coverage = breakdown.reduce((sum, item) => sum + item.weight, 0);
  return { score: coverage ? breakdown.reduce((sum, item) => sum + item.weight * item.score, 0) / coverage : null,
    coverage, rawCosine, breakdown };
}

export function hybridPair(viewer, candidate, method, features, vectors, options = {}) {
  if (Object.hasOwn(configs, method)) {
    const signals = (a, b) => ({ cosine: semanticPair(a, b, vectors),
      ...options.pairSignals?.[`${a.desired?.id}|${b.self?.id}`] });
    const result = scorePair(viewer, candidate, method === 'A' ? {} : {
      forward: signals(viewer, candidate), reverse: signals(candidate, viewer),
    }, configs[method]);
    const map = item => ({ score: item.combined, coverage: item.coverage, rawCosine: item.rawCosine,
      rawLogit: item.rawLogit, nli: item.nli, breakdown: item.components });
    return { forward: map(result.forward), reverse: map(result.reverse), reciprocal: result.reciprocal, coverage: result.coverage };
  }
  const config = { extractedOnly: method === 'extraction-only', share: method === 'E1-shared' ? .2 : 0, ...options };
  const forward = direction(viewer, candidate, features, vectors, config);
  const reverse = direction(candidate, viewer, features, vectors, config);
  return { forward, reverse, reciprocal: aggregate(forward.score, reverse.score), coverage: (forward.coverage + reverse.coverage) / 2 };
}
