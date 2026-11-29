import { aggregate, DEFAULT_WEIGHTS } from '../src/recommendations/scoring.js';

export const weights = [0, .1, .2, .3, .5, .7, 1];
const clamp = value => Math.max(0, Math.min(1, value));

export function scaleCosine(cosine, anchors) {
  if (cosine == null) return null;
  return clamp(anchors ? (cosine - anchors.low) / (anchors.high - anchors.low) : cosine);
}

export function overlappingFeature(group) {
  if (group.id === 'intent') return 'goal';
  return { communication: 'communication', planning: 'planning', personality: 'sociability',
    interests: 'interests' }[group.category] ?? null;
}

export function blend(direction, weight, method, anchors, slot) {
  const semantic = scaleCosine(direction.rawCosine, anchors);
  const structured = direction.structured;
  const structuredCoverage = direction.components.reduce((sum, component) => sum + component.weight, 0);
  const globalWeight = method === 'budget' && slot ? weight * DEFAULT_WEIGHTS[slot] : weight;
  if (method !== 'category' || !slot) {
    const s = structured == null ? 0 : 1 - globalWeight;
    const t = semantic == null ? 0 : globalWeight;
    return { score: s + t ? (s * (structured ?? 0) + t * (semantic ?? 0)) / (s + t) : null,
      coverage: s * structuredCoverage + t, semantic };
  }

  const slotWeight = DEFAULT_WEIGHTS[slot];
  const original = direction.components.find(component => component.key === slot)?.score ?? null;
  const other = direction.components.filter(component => component.key !== slot);
  const otherWeight = other.reduce((sum, component) => sum + component.weight, 0);
  const s = original == null ? 0 : 1 - weight;
  const t = semantic == null ? 0 : weight;
  const slotScore = s + t ? (s * (original ?? 0) + t * (semantic ?? 0)) / (s + t) : original;
  // A missing modality falls back to the other measurement within the slot.
  const effective = otherWeight + (slotScore == null ? 0 : slotWeight);
  const sum = other.reduce((total, component) => total + component.weight * component.score, 0);
  return { score: effective ? (sum + slotWeight * (slotScore ?? 0)) / effective : null,
    coverage: otherWeight + slotWeight * (s + t), semantic };
}

export function rescore(directions, weight, method, anchors, slot) {
  const forward = blend(directions.forward, weight, method, anchors, slot);
  const reverse = blend(directions.reverse, weight, method, anchors, slot);
  return { forward, reverse, reciprocal: aggregate(forward.score, reverse.score),
    arithmetic: aggregate(forward.score, reverse.score, 'arithmetic') };
}

export function rankScores(rows, score) {
  return [...rows].sort((a, b) => (score(b) ?? -Infinity) - (score(a) ?? -Infinity) || a.id.localeCompare(b.id));
}
