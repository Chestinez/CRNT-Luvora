import test from 'node:test';
import assert from 'node:assert/strict';
import { day, learn, rank, cosine } from '../src/discovery/domain.js';
import { validateEvent } from '../src/discovery/service.js';
import { fixtureId } from '../src/discovery/fixtures.js';

const now = Date.UTC(2026, 10, 6);
const posts = ['gaming','cooking','cooking','outdoors','gaming'].map((tag, i) => ({
  id: fixtureId(i + 10), topics: [tag], publishedAt: new Date(now - day),
  ...(i < 4 ? { modelKey: i === 3 ? 'b:v2' : 'b:v1', vector: i ? [0, 1] : [1, 0] } : {}),
}));
const event = (seq, index, type, age = 0) => ({ seq, postId: posts[index].id, type, at: new Date(now - age * day) });

test('event validation accepts server-clock records and rejects identity, dates and forged impressions', () => {
  const base = { eventId: fixtureId(1), eventType: 'SAVE', postId: posts[0].id };
  assert.equal(validateEvent(base).postId, posts[0].id);
  for (const input of [{ ...base, viewerId: fixtureId(2) }, { ...base, occurredAt: '2026-10-01' },
    { ...base, eventType: 'IMPRESSION' }, { ...base, topic: 'cooking' }, { ...base, eventType: '__proto__' }]) {
    assert.throws(() => validateEvent(input), { status: 400 });
  }
});

test('duplicate likes preserve original timestamp; undo clears state; replay is deterministic', () => {
  const history = [event(1, 0, 'LIKE', 5), event(2, 0, 'LIKE')];
  const state = learn(history, posts, { now });
  assert.deepEqual(state, learn([...history].reverse(), posts, { now }));
  assert.equal(state.likes.size, 1);
  assert.equal(state.topics.get('gaming').short, 0.5);
  assert.equal(state.topics.get('gaming').positive, 1);
  assert.ok(state.topics.get('gaming').long > state.topics.get('gaming').short);
  assert.equal(learn([...history, event(3, 0, 'UNLIKE')], posts, { now }).likes.size, 0);
});

test('reset removes learned evidence while retaining saved state, exact hides and topic controls', () => {
  const history = [event(1, 0, 'SAVE'), event(2, 1, 'HIDE'), { seq: 3, type: 'FOLLOW_TOPIC', topic: 'cooking' }];
  const state = learn(history, posts, { now, resetThrough: 3 });
  assert.equal(state.topics.size, 0);
  assert.ok(state.saves.has(posts[0].id) && state.hidden.has(posts[1].id) && state.followed.has('cooking'));
  assert.ok(!rank(posts, state, { now }).some(item => item.id === posts[1].id));
});

test('incompatible and missing vectors never contribute to the semantic score', () => {
  const state = learn([event(1, 0, 'SAVE'), event(2, 1, 'NOT_INTERESTED')], posts, { now });
  const byId = new Map(rank(posts, state, { algorithm: 'P2', now }).map(item => [item.id, item.components.semantic]));
  assert.equal(byId.get(posts[3].id), 0);
  assert.equal(byId.get(posts[4].id), 0);
  assert.ok(byId.get(posts[1].id) < 0);
  assert.equal(cosine([0, 0], [0, 1]), 0);
  assert.equal(cosine([1, 0], [1, 0]), 1);
});

test('negative evidence decays and can recover; cold start and disabled mode are deterministic', () => {
  const history = [event(1, 1, 'NOT_INTERESTED', 30)];
  const negative = learn(history, posts, { now });
  const recovered = learn([...history, event(2, 2, 'SAVE')], posts, { now });
  assert.ok(negative.topics.get('cooking').affinity < 0);
  assert.ok(recovered.topics.get('cooking').affinity > 0);
  const cold = learn([], posts, { now });
  assert.deepEqual(rank(posts, cold, { algorithm: 'P0', now }), rank([...posts].reverse(), cold, { algorithm: 'P0', now }));
  assert.deepEqual(rank(posts, recovered, { algorithm: 'P4', enabled: false, now }), rank(posts, cold, { algorithm: 'P0', now }));
});

test('P4 broadens the top of the feed while preserving the candidate set', () => {
  const state = learn([event(1, 1, 'LIKE')], posts, { now });
  const p3 = rank(posts, state, { algorithm: 'P3', now });
  const p4 = rank(posts, state, { algorithm: 'P4', now });
  assert.deepEqual(new Set(p3.map(item => item.id)), new Set(p4.map(item => item.id)));
  const coverage = rows => new Set(rows.slice(0, 2).flatMap(item => item.topics)).size;
  assert.ok(coverage(p4) >= coverage(p3));
});
