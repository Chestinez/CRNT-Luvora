import { decay, EVENT_WEIGHTS, learnedTraitFit, rankForYou } from './learning.js';
import { cosine } from './semantic.js';

const DAY_MS = 86_400_000;
const MAX_BIO_SHARE = 0.05;
const WINDOWS = [
  { halfLife: 7, share: 0.65 },
  { halfLife: 45, share: 0.35 },
];

export function buildBioTaste(events, sources, now = Date.now()) {
  const strongest = new Map();
  for (const event of events) {
    if (event.type !== 'profile_saved' && event.type !== 'connection_requested') continue;
    const source = sources.get(event.targetId);
    const at = new Date(event.at).getTime();
    if (!source?.vector || !event.sourceHash || event.sourceHash !== source.hash ||
        event.at == null || !Number.isFinite(at) || at > now) continue;
    const weight = EVENT_WEIGHTS[event.type];
    const previous = strongest.get(event.targetId);
    if (previous && (previous.weight > weight || (previous.weight === weight && previous.at <= at))) continue;
    strongest.set(event.targetId, { vector: source.vector, at, weight });
  }
  if (strongest.size < 2) return { evidenceCount: strongest.size, windows: [] };

  const samples = [...strongest.values()];
  const dimensions = samples[0].vector.length;
  const windows = WINDOWS.map(({ halfLife, share }) => {
    const vector = Array(dimensions).fill(0);
    let mass = 0;
    for (const sample of samples) {
      if (sample.vector.length !== dimensions) continue;
      const weight = sample.weight * decay((now - sample.at) / DAY_MS, halfLife);
      mass += weight;
      sample.vector.forEach((value, i) => { vector[i] += value * weight; });
    }
    return { vector, share, confidence: Math.min(1, mass / (3 * EVENT_WEIGHTS.profile_saved)) };
  });
  return { evidenceCount: strongest.size, windows };
}

export function rankForYouWithBio(alignment, learned, candidate, taste, vector) {
  const baseline = rankForYou(alignment, learned, candidate);
  if (!vector || !taste?.windows.length) return { score: baseline, bioWeight: 0 };
  const traitFit = learnedTraitFit(learned, candidate);
  let delta = 0, bioWeight = 0;
  for (const window of taste.windows) {
    if (window.vector.length !== vector.length) continue;
    const similarity = cosine(window.vector, vector);
    if (!Number.isFinite(similarity)) continue;
    const weight = MAX_BIO_SHARE * window.share * window.confidence;
    bioWeight += weight;
    delta += weight * ((1 + Math.max(-1, Math.min(1, similarity))) / 2 - traitFit);
  }
  return { score: baseline + delta, bioWeight };
}

