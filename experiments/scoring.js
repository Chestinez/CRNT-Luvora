import { aggregate, scoreReciprocal } from '../src/recommendations/scoring.js';

export const configs = {
  A: { semanticWeight: 0, crossWeight: 0, nli: false },
  B: { semanticWeight: 0.2, crossWeight: 0, nli: false },
  C1: { semanticWeight: 0.2, crossWeight: 0.1, nli: false },
  C2: { semanticWeight: 0.2, crossWeight: 0.1, nli: true },
};

// Negative cosine contributes zero. Sigmoid is a scaling hypothesis for logits, not calibration.
const clamp = x => Math.max(0, Math.min(1, x));
export function scorePair(viewer, candidate, signals = {}, config = configs.A) {
  const structured = scoreReciprocal(viewer, candidate);
  if (config.semanticWeight < 0 || config.crossWeight < 0 || config.semanticWeight + config.crossWeight > 1) {
    throw new Error('Text weights must be nonnegative and sum to at most 1');
  }
  const directional = (baseline, text = {}) => {
    const nli = text.nli ?? null;
    const contradiction = config.nli ? (nli?.contradiction ?? 0) : 0;
    const semantic = text.cosine == null ? null : clamp(text.cosine) * (1 - contradiction);
    const cross = text.logit == null ? null : (1 / (1 + Math.exp(-text.logit))) * (1 - contradiction);
    const weights = [
      [baseline.score, 1 - config.semanticWeight - config.crossWeight],
      [semantic, config.semanticWeight],
      [cross, config.crossWeight],
    ].filter(([score, weight]) => score != null && weight > 0);
    const coverage = weights.reduce((sum, [, weight]) => sum + weight, 0);
    const combined = coverage ? weights.reduce((sum, [score, weight]) => sum + score * weight, 0) / coverage : null;
    const evidenceCoverage = coverage - (baseline.score == null ? 0 :
      (1 - config.semanticWeight - config.crossWeight) * (1 - baseline.coverage));
    return { structured: baseline.score, components: baseline.components, semantic, cross, nli, combined,
      rawCosine: text.cosine ?? null, rawLogit: text.logit ?? null, coverage: evidenceCoverage };
  };
  const forward = directional(structured.viewerToCandidate, signals.forward);
  const reverse = directional(structured.candidateToViewer, signals.reverse);
  return { forward, reverse, reciprocal: aggregate(forward.combined, reverse.combined),
    coverage: (forward.coverage + reverse.coverage) / 2 };
}

export function textPairs(fixture) {
  return [
    [fixture.desired, fixture.self],
    [fixture.candidateDesired, fixture.viewerSelf],
  ];
}

// NLI expects factual hypotheses. Rewrite only supported prompt forms and abstain otherwise.
export function nliHypothesis(desired) {
  const statement = desired.match(/^I (?:want|like|value|prefer) (?:a partner|someone) who (.+)$/iu);
  if (!statement) return null;
  let predicate = statement[1].replace(/^(\p{L}+)/u, word => {
    if (word === 'is') return 'am';
    if (word === 'has') return 'have';
    if (word === 'does') return 'do';
    if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
    if (/(ches|shes|sses|xes|zes|oes)$/u.test(word)) return word.slice(0, -2);
    return word.replace(/s$/u, '');
  });
  predicate = predicate.replace(/\btheir\b/gu, 'my').replace(/\bthemself\b/gu, 'myself');
  return `I ${predicate}`;
}
