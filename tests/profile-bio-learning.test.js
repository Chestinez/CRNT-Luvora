import test from 'node:test';
import assert from 'node:assert/strict';
import { rankForYou } from '../src/recommendations/learning.js';
import { buildBioTaste, rankForYouWithBio } from '../src/recommendations/profile-bio-learning.js';

const now = Date.UTC(2026, 10, 7);
const day = 86_400_000;
const sources = new Map([
  ['a', { vector: [1, 0], hash: 'a' }], ['b', { vector: [1, 0], hash: 'b' }],
  ['c', { vector: [0, 1], hash: 'c' }], ['d', { vector: [0, 1], hash: 'd' }],
]);
const event = (targetId, days = 0, type = 'profile_saved', sourceHash = targetId) =>
  ({ targetId, at: now - days * day, type, sourceHash });
const candidate = { traits: { sociability: 50 } };
const score = (taste, vector, alignment = 0.6) => rankForYouWithBio(alignment, {}, candidate, taste, vector);

test('cold start, repeated saves, future interactions, and changed or unknown bios fall back', () => {
  const history = [event('a', 2), event('a', 1), event('b', -1), event('c', 1, 'profile_opened'),
    event('d', 1, 'profile_saved', 'before-edit'), event('d', 1, 'profile_saved', null)];
  const taste = buildBioTaste(history, sources, now);
  assert.equal(taste.evidenceCount, 1);
  assert.deepEqual(score(taste, [1, 0]), { score: rankForYou(0.6, {}, candidate), bioWeight: 0 });
});

test('matched wording breaks a trait tie with a bounded share and preserves exact missing-vector fallback', () => {
  const taste = buildBioTaste([event('a', 0, 'connection_requested'), event('b', 0, 'connection_requested'),
    event('c', 0, 'connection_requested')], sources, now);
  assert.equal(taste.evidenceCount, 3);
  assert.ok(Math.abs(score(taste, [1, 0]).bioWeight - 0.05) < 1e-10);
  assert.ok(score(taste, [1, 0]).score > score(taste, [0, 1]).score);
  assert.ok(score(taste, [1, 0], 0.5).score < score(taste, [0, 1], 0.7).score);
  for (const vector of [undefined, [1], [0, 0]]) {
    assert.deepEqual(score(taste, vector), { score: rankForYou(0.6, {}, candidate), bioWeight: 0 });
  }
});

test('recency reacts to a shift and an old-only taste loses influence even with the same cosine', () => {
  const oldOnly = buildBioTaste([event('a', 90), event('b', 90)], sources, now);
  const recentOnly = buildBioTaste([event('a'), event('b')], sources, now);
  assert.ok(score(oldOnly, [1, 0]).bioWeight < score(recentOnly, [1, 0]).bioWeight / 8);
  const changed = buildBioTaste([event('a', 30), event('b', 30), event('c'), event('d')], sources, now);
  assert.ok(score(changed, [0, 1]).score > score(changed, [1, 0]).score);
  assert.equal(changed.evidenceCount, 4);
});

test('a new duplicate cannot renew evidence, while a stronger connection request can', () => {
  const history = [event('a', 30), event('b', 30)];
  const original = buildBioTaste(history, sources, now);
  const duplicated = buildBioTaste([...history, event('a')].reverse(), sources, now);
  assert.deepEqual(duplicated, original);
  const requested = buildBioTaste([...history, event('a', 0, 'connection_requested')], sources, now);
  assert.equal(requested.evidenceCount, 2);
  assert.ok(score(requested, [1, 0]).bioWeight > score(original, [1, 0]).bioWeight);
});

