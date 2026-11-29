import { createHash } from 'node:crypto';
import { eligibility } from '../../src/recommendations/eligibility.js';
import { aggregate, scoreReciprocal } from '../../src/recommendations/scoring.js';

export const epoch = Date.UTC(2026, 0, 1);
export const dayMs = 86_400_000;
export const dimensions = ['sociability', 'communication', 'planning'];
export const catalogue = {
  quiet_evenings: ['quiet evenings','quiet weekend','low-key weekends','staying in'],
  soft_spoken: ['soft-spoken','soft spoken','speaks softly'],
  introverted: ['introverted','introvert','recharge alone'],
  shy_strangers: ['shy around strangers','shy with strangers'],
  calm_under_pressure: ['calm under pressure','calm in a crisis'],
  outdoors: ['hiking','outdoors','outdoor adventures'],
  lively_events: ['lively events','crowded parties','nightlife'],
  creative_hobbies: ['creative hobbies','craft workshops','pottery'],
};
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const clamp = x => Math.min(1, Math.max(0, x));
export const unit = n => (n >>> 0) / 4_294_967_296;
export function random(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return unit(state);
  };
}
export function traitSuggestions(text) {
  const clean = text.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, ' ').trim();
  return Object.entries(catalogue).filter(([, aliases]) => aliases.some(alias => (' ' + clean + ' ').includes(' ' + alias + ' ')))
    .map(([tag]) => tag);
}

export function snapshot(profile) {
  const traits = Object.fromEntries(dimensions.filter(key => Number.isFinite(profile.traits?.[key]))
    .map(key => [key, clamp(profile.traits[key] / 100) * 100]));
  const tags = [...new Set(profile.tags ?? [])].filter(tag => Object.hasOwn(catalogue, tag)).sort();
  const shape = { traits, tags, revision: profile.revision ?? 1 };
  return Object.freeze({ ...shape, traits: Object.freeze(traits), tags: Object.freeze(tags), hash: hash(shape) });
}

export const canRank = (viewer, candidate, day) =>
  eligibility(viewer, candidate, { now: new Date(epoch + day * dayMs) }).eligible &&
  !viewer.dealbreakers?.some(tag => candidate.tags.includes(tag)) &&
  !candidate.dealbreakers?.some(tag => viewer.tags.includes(tag));

const weights = { open: 0.05, save: 0.45, like: 0.75, request: 1, not_my_type: -0.75, dismiss: -0.12 };
const strengths = Object.fromEntries(Object.entries(weights).map(([type, value]) => [type, Math.abs(value)]));
const strong = ['save','like','request','not_my_type'];
export function learn(events, day, shortHalfLife = 7, longHalfLife = 45) {
  const viewers = new Map();
  for (const event of events) {
    if (event.day >= day) continue;
    let state = viewers.get(event.viewer);
    if (!state) viewers.set(event.viewer, state = { shown: new Set(), choices: new Map() });
    if (event.type === 'impression') { state.shown.add(event.target); continue; }
    const previous = state.choices.get(event.target);
    if (event.type === 'unsave') {
      if (previous?.type === 'save') state.choices.delete(event.target);
      continue;
    }
    if (!event.features || !Object.hasOwn(weights, event.type)) continue;
    if (previous) {
      if (previous.type === event.type || (previous.type === 'request' && event.type !== 'not_my_type')) continue;
      if (Math.sign(weights[previous.type]) === Math.sign(weights[event.type]) && strengths[previous.type] > strengths[event.type]) continue;
    }
    state.choices.set(event.target, event);
  }
  const result = new Map();
  for (const [viewer, { shown, choices }] of viewers) {
    const windows = [shortHalfLife, longHalfLife].map(halfLife => {
      const traits = {}, tags = {};
      const evidence = new Set(), activeDays = new Set();
      let mass = 0, positive = 0, negative = 0;
      for (const event of choices.values()) {
        const age = day - event.day;
        const weight = weights[event.type] * 2 ** (-age / halfLife);
        for (const [key, value] of Object.entries(event.features.traits)) {
          const entry = traits[key] ??= { sum: 0, mass: 0 };
          entry.sum += weight * (value / 100 - 0.5) * 2;
          entry.mass += Math.abs(weight);
        }
        for (const tag of event.features.tags) tags[tag] = (tags[tag] ?? 0) + weight;
        if (!strong.includes(event.type)) continue;
        if (weight > 0) positive += weight;
        else negative -= weight;
        mass += Math.abs(weight);
        if (age <= 3 * halfLife) {
          evidence.add(event.target);
          activeDays.add(event.day);
        }
      }
      const consistency = mass ? 0.5 + 0.5 * Math.abs(positive - negative) / mass : 0;
      const confidence = Math.min(1, mass / 5) * Math.min(1, evidence.size / 4) *
        Math.min(1, activeDays.size / 3) * Math.min(1, shown.size / 8) * consistency;
      return { traits, tags, confidence, evidence: evidence.size };
    });
    result.set(viewer, { windows, shown: shown.size });
  }
  return result;
}

export function tasteFit(state, candidate, hybrid = false) {
  if (!state) return { fit: 0.5, confidence: 0 };
  const view = snapshot(candidate);
  let fit = 0.5, confidence = 0;
  for (const [i, window] of state.windows.entries()) {
    const share = i === 0 ? 0.65 : 0.35;
    const numeric = Object.entries(view.traits).map(([key, value]) => {
      const entry = window.traits[key];
      return entry ? (entry.sum / (entry.mass + 2)) * (value / 50 - 1) : 0;
    });
    const tags = view.tags.map(tag => Math.tanh((window.tags[tag] ?? 0) / 3));
    const avg = list => list.reduce((sum, value) => sum + value, 0) / Math.max(list.length, 1);
    const signal = hybrid ? 0.45 * avg(numeric) + 0.55 * avg(tags) : avg(numeric);
    fit += 0.5 * share * signal;
    confidence += share * window.confidence;
  }
  return { fit: clamp(fit), confidence };
}

export const algorithms = ['structured','fixed80','adaptive','trait_hybrid','viewer_only','reciprocal','geometric','minimum','reranker','popular','item_neighbors','user_neighbors'];
export function features(viewer, candidate, state, legacy, collaborative = {}) {
  const scoring = scoreReciprocal(viewer, candidate);
  const base = scoring.preferenceAlignmentScore ?? 0.5;
  const forward = scoring.viewerToCandidate.score ?? 0.5;
  const reverse = scoring.candidateToViewer.score ?? 0.5;
  const v = tasteFit(state.get(viewer.id), candidate);
  const a = tasteFit(state.get(viewer.id), candidate, true);
  const b = tasteFit(state.get(candidate.id), viewer, true);
  const x = forward + a.confidence * 0.3 * (a.fit - forward);
  const y = reverse + b.confidence * 0.3 * (b.fit - reverse);
  return { base, forward, reverse, coverage: scoring.coverage, numeric: v.fit, hybrid: a.fit,
    confidence: a.confidence, reverseConfidence: b.confidence, forwardFit: x, reverseFit: y,
    fixed: legacy, popular: collaborative.popular ?? 0, item: collaborative.item ?? 0,
    user: collaborative.user ?? 0 };
}

export const predictor = f => [f.base, f.forward, f.reverse, f.hybrid * f.confidence,
  f.reverseFit, f.coverage, f.popular, f.item, f.user];
export function score(name, f, model, cap = 0.25) {
  const weight = cap * f.confidence;
  switch (name) {
    case 'structured': return f.base;
    case 'fixed80': return f.fixed;
    case 'adaptive': return f.base + weight * (f.numeric - f.base);
    case 'trait_hybrid': return f.base + weight * (f.hybrid - f.base);
    case 'viewer_only': return f.forwardFit;
    case 'reciprocal': return aggregate(f.forwardFit, f.reverseFit);
    case 'geometric': return aggregate(f.forwardFit, f.reverseFit, 'geometric');
    case 'minimum': return aggregate(f.forwardFit, f.reverseFit, 'minimum');
    case 'reranker': return model ? predictor(f).reduce((sum, value, i) => sum + value * model[i + 1], model[0]) : f.base;
    case 'popular': return f.popular;
    case 'item_neighbors': return f.item || f.base * 0.001;
    case 'user_neighbors': return f.user || f.base * 0.001;
    default: throw new Error('Unknown ranking algorithm');
  }
}

