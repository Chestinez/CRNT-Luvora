import { randomUUID } from 'node:crypto';
import { algorithms, learn, postEvents, rank, topicEvents } from './domain.js';

export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const problem = (status, message) => Object.assign(new Error(message), { status });

export function validateEvent(input) {
  const { eventId, eventType, postId, topic, requestId, position } = input ?? {};
  const isTopic = topicEvents.has(eventType), impression = eventType === 'IMPRESSION';
  if (typeof eventId !== 'string' || !uuid.test(eventId) ||
      (!isTopic && !impression && !postEvents.has(eventType))) throw problem(400, 'Invalid discovery event.');
  if (isTopic ? (typeof topic !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(topic) || postId !== undefined)
    : (typeof postId !== 'string' || !uuid.test(postId) || topic !== undefined)) throw problem(400, 'Invalid event target.');
  if (impression ? (typeof requestId !== 'string' || !uuid.test(requestId) || !Number.isInteger(position) ||
    position < 1 || position > 10000) : (requestId !== undefined || position !== undefined)) {
    throw problem(400, 'Invalid impression context.');
  }
  if (Object.keys(input).some(key => !['eventId','eventType','postId','topic','requestId','position'].includes(key))) {
    throw problem(400, 'Unknown event fields. Event time and identity are assigned by the server.');
  }
  return { id: eventId.toLowerCase(), type: eventType, postId: postId?.toLowerCase() ?? null,
    topic: topic ?? null, requestId: requestId?.toLowerCase() ?? null, position: position ?? null };
}

export function createDiscoveryService(repository) {
  async function read(viewerId) {
    // Keep these sequential so the same adapter also works with the isolated one-connection SQL harness.
    const settings = await repository.settings(viewerId);
    const posts = await repository.posts(viewerId);
    const events = await repository.events(viewerId);
    return { settings, posts, events, state: learn(events, posts, settings) };
  }
  return {
    async event(viewerId, input) {
      const event = validateEvent(input);
      return repository.locked(viewerId, async db => {
        const existing = await repository.existing(viewerId, event.id, db);
        if (existing) {
          if (Object.keys(event).some(key => existing[key] !== event[key])) throw problem(409, 'Event ID already used.');
          return { recorded: false };
        }
        if (event.postId && !(await repository.posts(viewerId, { target: event.postId, db })).length) {
          throw problem(404, 'Post unavailable.');
        }
        if (event.type === 'IMPRESSION' && !await repository.wasDelivered(viewerId, event, db)) {
          throw problem(404, 'Feed position unavailable.');
        }
        if (event.topic && !(await repository.posts(viewerId, { db })).some(post => post.topics.includes(event.topic))) {
          throw problem(404, 'Topic unavailable.');
        }
        return { recorded: await repository.record(viewerId, event, db) };
      });
    },
    async interests(viewerId) {
      const { settings, state, posts, events } = await read(viewerId);
      const visible = new Set(posts.map(post => post.id));
      return { enabled: settings.enabled, topics: Object.fromEntries(state.topics),
        availableTopics: [...new Set(posts.flatMap(post => post.topics))].sort(),
        followed: [...state.followed], muted: [...state.muted], lastUpdate: state.lastUpdate,
        recent: events.filter(event => event.seq > settings.resetThrough && event.type !== 'IMPRESSION'
          && (!event.postId || visible.has(event.postId))).slice(-15).reverse().map(({ type, postId, topic, at }) => ({ type, postId, topic, at })),
      };
    },
    async update(viewerId, { enabled = null, reset = false }) {
      return repository.locked(viewerId, async db => {
        await repository.update(viewerId, enabled, reset, db);
        return { updated: true };
      });
    },
    async feed(viewerId, { algorithm = 'P4', cursor, limit = '10', comparison = false } = {}) {
      if (!algorithms.includes(algorithm) || typeof limit !== 'string' || !/^(?:[1-9]|[12][0-9]|30)$/.test(limit)) {
        throw problem(400, 'Invalid feed algorithm or limit.');
      }
      const start = performance.now(), now = Date.now();
      const { settings, posts, state } = await read(viewerId);
      const model = settings.enabled ? algorithm : 'P0';
      let offset = 0, requestId, items;
      if (cursor !== undefined) {
        const match = typeof cursor === 'string' && /^([a-f\d-]{36})\.(\d{1,5})$/.exec(cursor);
        if (!match || !uuid.test(match[1])) throw problem(400, 'Invalid feed cursor.');
        requestId = match[1];
        offset = Number(match[2]);
        items = await repository.snapshot(viewerId, requestId);
        if (!items || offset < 1 || offset >= items.length) throw problem(404, 'Feed cursor unavailable.');
      } else {
        requestId = randomUUID();
        items = rank(posts, state, { algorithm: model, enabled: settings.enabled, now });
        await repository.saveSnapshot(viewerId, requestId, items);
      }
      const lookup = new Map(posts.map(({ vector, modelKey, ...post }) => [post.id, post]));
      const visible = (item) => lookup.has(item.id) && !state.hidden.has(item.id);
      const page = [];
      let end = offset;
      for (; end < items.length && page.length < Number(limit); end++) {
        const item = items[end];
        if (visible(item)) page.push({ ...item, ...lookup.get(item.id), position: end + 1,
          liked: state.likes.has(item.id), saved: state.saves.has(item.id) });
      }
      while (end < items.length && !visible(items[end])) end++;
      await repository.recordDelivery(viewerId, requestId, page);
      return { requestId, model, semanticAvailable: posts.some(post => post.vector), items: page,
        nextCursor: end < items.length ? requestId + '.' + end : null,
        ...(comparison ? { comparisons: Object.fromEntries(algorithms.map(key => [key,
          (settings.enabled ? rank(posts, state, { algorithm: key, now }) : items).filter(visible).slice(0, 10).map(item =>
            ({ ...item, title: lookup.get(item.id).title, postType: lookup.get(item.id).postType }))])) } : {}),
        serviceMs: performance.now() - start };
    },
  };
}
