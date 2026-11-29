import { decay } from '../recommendations/learning.js';

export const algorithms = ['P0', 'P1', 'P2', 'P3', 'P4'];
export const config = Object.freeze({
  shortDays: 5, longDays: 45, recentBlend: 0.65,
  weights: Object.freeze({ OPEN: 0.15, LIKE: 1, SAVE: 2, MORE_LIKE_THIS: 3, NOT_INTERESTED: -2 }),
  recentExposureDays: 2, exposurePenalty: 0.18, diversityPenalty: 0.14, explorationBonus: 0.08,
});
export const day = 86_400_000;
export const postEvents = new Set([
  'OPEN', 'LIKE', 'UNLIKE', 'SAVE', 'UNSAVE', 'MORE_LIKE_THIS', 'NOT_INTERESTED', 'HIDE',
]);
export const topicEvents = new Set(['FOLLOW_TOPIC', 'UNFOLLOW_TOPIC', 'LESS_TOPIC', 'CLEAR_LESS_TOPIC']);

const families = {
  LIKE: 'LIKE', UNLIKE: 'LIKE', SAVE: 'SAVE', UNSAVE: 'SAVE',
  FOLLOW_TOPIC: 'FOLLOW_TOPIC', UNFOLLOW_TOPIC: 'FOLLOW_TOPIC',
  LESS_TOPIC: 'LESS_TOPIC', CLEAR_LESS_TOPIC: 'LESS_TOPIC',
};

export function normalize(vector) {
  const length = Math.hypot(...vector);
  return Number.isFinite(length) && length > 1e-9 ? vector.map(value => value / length) : null;
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  const left = normalize(a), right = normalize(b);
  return left && right ? Math.max(-1, Math.min(1, left.reduce((sum, value, i) => sum + value * right[i], 0))) : 0;
}

export function learn(events, posts, { now = Date.now(), resetThrough = 0, settings = config } = {}) {
  const byId = new Map(posts.map(post => [post.id, post]));
  const effective = new Map(), hidden = new Set(), seen = new Map(), likes = new Set(), saves = new Set();
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) {
    if (event.postId && !byId.has(event.postId)) continue;
    const { type, postId, topic, at } = event;
    if (type === 'HIDE') hidden.add(postId);
    else if (type === 'IMPRESSION') {
      const previous = seen.get(postId);
      seen.set(postId, { count: (previous?.count ?? 0) + 1, at });
    } else {
      const key = JSON.stringify([postId ?? topic, families[type] ?? type, Boolean(topic)]);
      const previous = effective.get(key);
      // Repeated active likes, saves and topic controls must not refresh their original weight.
      if (previous?.type !== type || (previous.seq <= resetThrough && event.seq > resetThrough)) effective.set(key, event);
    }
  }

  const topics = new Map(), vectors = new Map();
  const followed = new Set(), muted = new Set();
  let lastUpdate = null;
  for (const event of effective.values()) {
    const { type, postId, topic, at } = event;
    if (type === 'LIKE') likes.add(postId);
    if (type === 'SAVE') saves.add(postId);
    if (type === 'FOLLOW_TOPIC') followed.add(topic);
    if (type === 'LESS_TOPIC') muted.add(topic);
    if (event.seq <= resetThrough || !settings.weights[type]) continue;
    const post = byId.get(postId);
    const age = (now - new Date(at)) / day;
    const strength = settings.weights[type];
    const short = strength * decay(age, settings.shortDays);
    const long = strength * decay(age, settings.longDays);
    if (!lastUpdate || new Date(at) > new Date(lastUpdate)) lastUpdate = at;
    for (const tag of post.topics) {
      const item = topics.get(tag) ?? { short: 0, long: 0, positive: 0, negative: 0 };
      item.short += short / post.topics.length;
      item.long += long / post.topics.length;
      item[strength > 0 ? 'positive' : 'negative']++;
      topics.set(tag, item);
    }
    if (post.vector && post.modelKey) {
      const key = post.modelKey;
      const bundle = vectors.get(key) ?? { positive: [], negative: [], perTopic: new Map() };
      const weight = Math.abs(short * settings.recentBlend + long * (1 - settings.recentBlend));
      bundle[strength > 0 ? 'positive' : 'negative'].push({ vector: post.vector, weight });
      if (strength > 0) for (const tag of post.topics) {
        const samples = bundle.perTopic.get(tag) ?? [];
        samples.push({ vector: post.vector, weight: weight / post.topics.length });
        bundle.perTopic.set(tag, samples);
      }
      vectors.set(key, bundle);
    }
  }
  const centroid = samples => {
    if (!samples.length) return null;
    const sum = samples[0].vector.map(() => 0);
    for (const { vector, weight } of samples) {
      if (vector.length === sum.length) vector.forEach((value, i) => { sum[i] += value * weight; });
    }
    return normalize(sum);
  };
  for (const [key, bundle] of vectors) {
    vectors.set(key, { positive: centroid(bundle.positive), negative: centroid(bundle.negative),
      perTopic: [...bundle.perTopic.values()].map(centroid).filter(Boolean) });
  }
  for (const value of topics.values()) {
    value.affinity = Math.tanh((value.short * settings.recentBlend + value.long * (1 - settings.recentBlend)) / 3);
  }
  return { topics, vectors, followed, muted, hidden, seen, likes, saves, lastUpdate };
}

export function rank(posts, state, { algorithm = 'P4', enabled = true, now = Date.now(), settings = config } = {}) {
  const mode = enabled ? algorithm : 'P0';
  const candidates = posts.filter(post => !state.hidden.has(post.id)).map(post => {
    const fresh = decay((now - new Date(post.publishedAt)) / day, 14);
    const exposure = enabled && state.seen.get(post.id);
    const repeat = exposure ? settings.exposurePenalty * decay((now - new Date(exposure.at)) / day,
      settings.recentExposureDays) * Math.min(1, exposure.count / 2 + 0.25) : 0;
    const explicit = mode === 'P0' ? 0 : Math.max(0, ...post.topics.map(tag => state.followed.has(tag) ? 0.26 : 0))
      - (post.topics.some(tag => state.muted.has(tag)) ? 0.32 : 0);
    const affinity = post.topics.reduce((sum, tag) => sum + (state.topics.get(tag)?.affinity ?? 0), 0)
      / Math.max(1, post.topics.length);
    const bundle = ['P2', 'P3', 'P4'].includes(mode) && state.vectors.get(post.modelKey);
    const global = cosine(post.vector, bundle?.positive);
    const semantic = bundle && post.vector
      ? (mode === 'P2' ? global : Math.max(global, ...bundle.perTopic.map(vector => cosine(post.vector, vector))))
        - 0.35 * Math.max(0, cosine(post.vector, bundle.negative)) : 0;
    const topicSignal = mode === 'P1' ? 0.60 * affinity : ['P3', 'P4'].includes(mode) ? 0.40 * affinity : 0;
    const vectorSignal = mode === 'P2' ? 0.65 * semantic : ['P3', 'P4'].includes(mode) ? 0.30 * semantic : 0;
    const novel = mode === 'P4' && post.topics.length > 0 &&
      post.topics.every(tag => !state.topics.has(tag) && !state.followed.has(tag) && !state.muted.has(tag));
    return { id: post.id, topics: post.topics,
      score: 0.26 * fresh + topicSignal + vectorSignal + explicit - repeat,
      components: { fresh, affinity: topicSignal, semantic: vectorSignal, explicit, repeat },
      novel };
  });
  const compare = (a, b) => b.score - a.score || a.id.localeCompare(b.id);
  candidates.sort(compare);
  if (mode !== 'P0' && mode !== 'P4') return candidates;
  const head = [], counts = new Map();
  for (let slot = 0; candidates.length && slot < 20; slot++) {
    const adjusted = candidates.map((item, index) => {
      const repeats = Math.max(0, ...item.topics.map(tag => counts.get(tag) ?? 0));
      const diversity = (mode === 'P4' ? settings.diversityPenalty : 0.10) * repeats;
      const exploration = item.novel && slot % 5 === 4 ? settings.explorationBonus : 0;
      return { ...item, index, score: item.score - diversity + exploration,
        components: { ...item.components, diversity, exploration } };
    }).sort(compare)[0];
    const { index, ...selected } = adjusted;
    candidates.splice(index, 1);
    for (const tag of selected.topics) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    head.push(selected);
  }
  return [...head, ...candidates];
}
