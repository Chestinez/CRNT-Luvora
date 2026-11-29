import { aggregate, scoreReciprocal } from '../../src/recommendations/scoring.js';
import { catalogue, clamp, hash, learn, snapshot, tasteFit } from '../v5/domain.js';
import { mayMatch } from './contract.js';

export const policies = ['structured', 'fixed-30', 'age-ramp-65', 'gated-30', 'gated-55', 'shift-gated-65'];

export function learnedShare(policy, confidence, days, shift = false) {
  if (confidence <= 0) return 0;
  switch (policy) {
    case 'structured': return 0;
    case 'fixed-30': return 0.3;
    case 'age-ramp-65': return 0.30 + 0.35 * clamp(days / 30);
    case 'gated-30': return 0.3 * confidence;
    case 'gated-55': return 0.55 * confidence;
    case 'shift-gated-65': return (shift ? 0.65 : 0.3) * confidence;
    default: throw new RangeError('Unknown ranking policy');
  }
}

function direction(base, fit, confidence, days, shift, policy) {
  if (base == null || fit == null) return base;
  return base + learnedShare(policy, confidence, days, shift) * (fit - base);
}

export function blendPair({ forward, reverse, viewer, candidate }, policy) {
  const use = (base, side) => direction(base, side.fit, side.confidence, side.days, side.shift, policy);
  return aggregate(use(forward, viewer), use(reverse, candidate));
}

// Require several distinct observed targets in both windows and a directional sign change.
// The long window is a decayed mixture of history, so this is a conservative drift proxy.
export function hasSustainedShift(state) {
  if (!state) return false;
  const [recent, long] = state.windows;
  if (!recent || !long || recent.evidence < 4 || long.evidence < 4
    || recent.confidence < 0.10 || long.confidence < 0.10) return false;
  return Object.entries(recent.traits).some(([key, r]) => {
    const l = long.traits[key];
    return l && r.mass >= 1 && l.mass >= 1 && r.sum * l.sum < 0
      && Math.abs(r.sum / r.mass - l.sum / l.mass) >= 0.4;
  });
}

export function rankPair(viewer, candidate, { now, policy = 'structured', viewerState, candidateState,
  viewerDays = 0, candidateDays = 0 }) {
  if (!mayMatch(viewer, candidate, now)) return null;
  const scoring = scoreReciprocal(viewer, candidate);
  const side = (person, target, state, days) => {
    const targetHasFeatures = Object.keys(target.traits).length > 0 || target.tags.some(tag => Object.hasOwn(catalogue, tag));
    const model = person.learningEnabled && targetHasFeatures ? state?.model : null;
    const taste = tasteFit(model, target, true);
    const downside = model && state ? reasonPenalty(state.reasons, target) : 0;
    return { ...taste, fit: clamp(taste.fit - downside), days, shift: hasSustainedShift(model) };
  };
  const a = side(viewer, candidate, viewerState, viewerDays);
  const b = side(candidate, viewer, candidateState, candidateDays);
  if (viewerState?.hidden.has(candidate.id)) return null;
  return { id: candidate.id, score: blendPair({ forward: scoring.viewerToCandidate.score,
    reverse: scoring.candidateToViewer.score, viewer: a, candidate: b }, policy), coverage: scoring.coverage };
}

const strengths = Object.freeze({ impression: 0, save: 1, request: 2, not_my_type: 3 });
const supportedReasons = new Set(['quiet_evenings', 'lively_events', 'outdoors', 'creative_hobbies']);

export function confirmedReason(reason, presentedTags) {
  // The UI may suggest a canonical reason, but the event records only a confirmed, present, allowlisted tag.
  return reason?.confirmed === true && supportedReasons.has(reason.tag) && presentedTags.includes(reason.tag)
    ? reason.tag : null;
}

export function newFeedbackState(viewerId, enabled = true) {
  return { viewerId, enabled, epoch: 0, policyRevision: 0, events: new Map(), undone: new Set() };
}

export function updateLearning(state, enabled) {
  state.enabled = enabled;
  state.epoch += 1;
  state.policyRevision += 1;
  // Keep explicit profile hides, clear learned evidence and scoped reasons.
  state.events = new Map([...state.events].flatMap(([id, e]) => {
    if (e.type !== 'not_my_type' || state.undone.has(id)) return [];
    return [[id, { ...e, features: null, reason: null, learning: false }]];
  }));
  state.undone = new Set();
}

export function recordFeedback(state, action, { viewer, currentTarget, delivery, day, now }) {
  if (viewer.id !== state.viewerId || !action.id || !Object.hasOwn(strengths, action.type)
    || !Number.isFinite(day) || delivery.viewerId !== viewer.id || delivery.targetId !== currentTarget.id
    || delivery.policyRevision !== state.policyRevision || delivery.profileRevision !== delivery.features.revision) {
    throw new Error('Invalid or stale delivery');
  }
  const fingerprint = hash([delivery.targetId, delivery.id, action.type, action.reason?.tag, action.reason?.confirmed]);
  const previous = state.events.get(action.id);
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('Event ID conflict');
    return false;
  }
  if (!mayMatch(viewer, currentTarget, now)) throw new Error('Target no longer available');
  if (!state.enabled && action.type !== 'not_my_type') return false;
  state.events.set(action.id, {
    viewer: viewer.id, target: currentTarget.id, type: action.type, day, fingerprint,
    features: state.enabled ? delivery.features : null,
    reason: state.enabled ? confirmedReason(action.reason, delivery.features.tags) : null,
    learning: state.enabled,
  });
  return true;
}

export function delivered(state, id, target) {
  return { id, viewerId: state.viewerId, targetId: target.id, profileRevision: target.revision,
    policyRevision: state.policyRevision, features: snapshot(target) };
}

export function undoFeedback(state, viewerId, eventId) {
  if (viewerId !== state.viewerId || !state.events.has(eventId)) return false;
  const added = !state.undone.has(eventId);
  state.undone.add(eventId);
  if (added) state.policyRevision += 1;
  return added;
}

export function replayFeedback(state, asOf) {
  const active = new Map(), exposed = new Map();
  for (const [id, e] of state.events) {
    if (state.undone.has(id) || e.day >= asOf) continue;
    if (e.type === 'impression') {
      if (e.learning && !exposed.has(e.target)) exposed.set(e.target, e);
      continue;
    }
    if (!active.has(e.target) || strengths[e.type] > strengths[active.get(e.target).type]) active.set(e.target, e);
  }
  const events = [...exposed.values()];
  const hidden = new Set(), reasons = new Map();
  for (const e of active.values()) {
    if (e.type === 'not_my_type') {
      hidden.add(e.target);
      if (e.reason) {
        const mass = 2 ** (-(asOf - e.day) / 14);
        const total = reasons.get(e.reason) ?? { count: 0, mass: 0 };
        reasons.set(e.reason, { count: total.count + 1, mass: total.mass + mass });
      }
    } else if (e.learning) {
      events.push(e);
    }
  }
  return { hidden, reasons, model: learn(events, asOf).get(state.viewerId) };
}

export function reasonPenalty(reasons, target) {
  return Math.max(0, ...target.tags.map(tag => {
    const reason = reasons.get(tag);
    return reason?.count >= 2 ? 0.12 * Math.min(1, reason.mass / 3) : 0;
  }));
}

