import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptMatch, coupleComponents, discoveryFilters, discoveryScore, mayMatch, nestedProfileAdapter,
  profileContract, takePage, visiblePost } from '../experiments/v6/contract.js';
import { confirmedReason, delivered, learnedShare, newFeedbackState, rankPair, reasonPenalty,
  recordFeedback, replayFeedback, undoFeedback, updateLearning } from '../experiments/v6/learning.js';
import { couplePost, nestedShape, now, person, rawProfile } from '../experiments/v6/fixtures.js';

test('two record shapes produce identical eligibility and scores, including missing soft evidence', () => {
  const rows = [rawProfile('a'), rawProfile('b', 75, 25, { traits: {} }),
    rawProfile('c', 40, 45, { blockedIds: ['a'] }), rawProfile('d', 50, 45)];
  const evaluate = adapter => {
    const [viewer, ...pool] = rows.map(adapter);
    return pool.map(target => rankPair(viewer, target, { now }));
  };
  assert.deepEqual(evaluate(profileContract), evaluate(row => nestedProfileAdapter(nestedShape(row))));
  assert.deepEqual(Object.keys(profileContract(rows[1]).traits), []);
  assert.equal(evaluate(profileContract)[1], null);
});

test('hard rules are mutual and fail closed for unknown or malformed required data', () => {
  const a = person('a'), eligible = person('b', 75, 25);
  assert.ok(mayMatch(a, eligible, now));
  for (const bad of [
    { birthDate: '2008-06-02' }, { birthDate: '2000-02-30' }, { birthDate: undefined },
    { activeMatches: 1 }, { activeMatches: undefined }, { datingStatus: 'matched' },
    { discoverable: false }, { accountStatus: 'suspended' }, { blockedIds: ['a'] },
    { genderIdentity: undefined }, { seekingGenders: [] }, { relationshipGoal: null },
    { preferences: { hardAge: true, ageMin: 50, ageMax: 20 } },
    { preferences: { hardAge: true, ageMin: 20 } },
    { preferences: { hardRegion: true, regions: [] } },
    { preferences: { hardGoal: true, goals: [] } },
    { excludedLifestyleTags: ['unknown_tag'] },
  ]) assert.equal(mayMatch(a, person('b', 75, 25, bad), now), false, JSON.stringify(bad));
  assert.equal(mayMatch(person('a', 25, 75, { excludedLifestyleTags: ['lively_events'] }), eligible, now), false);
  assert.equal(mayMatch(person('a', 25, 75, { excludedLifestyleTags: ['quiet_evenings'] }), eligible, now), true);
});

test('two pending requests can exist and only one may be accepted', () => {
  const people = new Map(['a', 'b', 'c'].map(id => [id, person(id)]));
  const one = { id: '1', from: 'a', to: 'b', state: 'pending' };
  const two = { id: '2', from: 'a', to: 'c', state: 'pending' };
  const attempt = (request, actorId) => acceptMatch({ request, actorId, profiles: people, now });
  assert.equal(attempt(one, 'a'), null);
  assert.equal(attempt(one, 'b').state, 'accepted');
  assert.equal(attempt(two, 'c'), null);
  assert.equal(attempt(one, 'b'), null);
  assert.equal(rankPair(people.get('a'), people.get('c'), { now }), null);
});

test('page refills across removed items and rejects cross-user or pre-reset cursors', () => {
  const viewer = person('viewer');
  const pool = new Map(['a', 'b', 'c'].map(id => [id, person(id)]));
  const snapshot = { viewerId: viewer.id, policyRevision: 2, ids: ['a', 'b', 'c'] };
  const canSee = (a, b) => mayMatch(a, b, now);
  const first = takePage(snapshot, viewer, 2, pool, canSee, 0, 1);
  assert.deepEqual(first, { ids: ['a'], next: 1 });
  pool.set('b', person('b', 25, 75, { blockedIds: [viewer.id] }));
  assert.deepEqual(takePage(snapshot, viewer, 2, pool, canSee, first.next, 1), { ids: ['c'], next: null });
  assert.throws(() => takePage(snapshot, viewer, 3, pool, canSee, 0, 1), /fresh snapshot/);
  assert.throws(() => takePage(snapshot, person('other'), 2, pool, canSee, 0, 1), /fresh snapshot/);
  assert.throws(() => takePage(snapshot, viewer, 2, pool, canSee, 0, 0), /Invalid page/);
});

test('Discovery separates type and topic mutes, two-party consent, and pair metadata', () => {
  const viewer = person('v'), a = person('a'), b = person('b', 75, 25);
  const people = new Map([viewer, a, b].map(p => [p.id, p]));
  const post = couplePost('story', a, b, ['cooking']);
  const see = (overrides = {}) => visiblePost({ viewer, post, people, filters: discoveryFilters(), now, ...overrides });
  assert.ok(see());
  assert.equal(see({ filters: discoveryFilters({ mutedTypes: ['Couple'] }) }), false);
  assert.equal(see({ filters: discoveryFilters({ mutedTags: [' Cooking '] }) }), false);
  assert.equal(see({ post: { ...post, revision: 2 } }), false);
  assert.equal(see({ post: { ...post, publishedAt: +now + 1 } }), false);
  assert.equal(see({ post: { ...post, pair: { ...post.pair, publishApprovals: [post.pair.publishApprovals[0]] } } }), false);
  const noFeatures = { ...post, pair: { ...post.pair, featureApprovals: [] } };
  assert.ok(see({ post: noFeatures }));
  assert.equal(coupleComponents(viewer, noFeatures, people), null);
  assert.equal(discoveryScore({ viewer, post: noFeatures, people, contentTopics: new Map([['cooking', 0.8]]) }), 0.8);
  const matched = person('v', 25, 75, { activeMatches: 1, datingStatus: 'matched' });
  assert.ok(see({ viewer: matched }));
  assert.equal(see({ viewer: matched, post: { ...post, type: 'single' } }), false);
  assert.equal(coupleComponents(matched, post, people), null);
  people.set('b', person('b', 75, 25, { blockedIds: ['v'] }));
  assert.equal(see(), false);
});

test('both partner roles are tried and both signals put the combined story first', () => {
  const viewer = person('v'), quiet = person('quiet'), social = person('social', 75, 25);
  const other = person('other', 90, 10, { traits: { sociability: 90, communication: 15, planning: 15 } });
  const fourth = person('fourth', 92, 10, { traits: { sociability: 92, communication: 20, planning: 20 } });
  const people = new Map([viewer, quiet, social, other, fourth].map(p => [p.id, p]));
  const both = couplePost('both', quiet, social, ['cooking']);
  const reversed = couplePost('swapped', social, quiet, ['cooking']);
  const pairOnly = couplePost('pair', quiet, social, ['travel']);
  const topicOnly = couplePost('topic', other, fourth, ['cooking']);
  const score = post => discoveryScore({ viewer, post, people, contentTopics: new Map([['cooking', 1], ['travel', 0.1]]) });
  assert.equal(score(both), score(reversed));
  assert.ok(score(both) > score(pairOnly));
  assert.ok(score(both) > score(topicOnly));
});

test('reject reasons scope learning to a confirmed tag across different profiles', () => {
  const viewer = person('v'), a = person('a', 80), b = person('b', 80);
  const state = newFeedbackState(viewer.id);
  const reason = { tag: 'lively_events', confirmed: true };
  const send = (id, currentTarget, reason) => recordFeedback(state, { id, type: 'not_my_type', reason },
    { viewer, currentTarget, day: 1, now, delivery: delivered(state, id, currentTarget) });
  assert.equal(confirmedReason({ tag: 'lively_events', confirmed: false }, a.tags), null);
  assert.equal(confirmedReason({ tag: 'outdoors', confirmed: true }, a.tags), null);
  assert.equal(send('one', a, reason), true);
  assert.equal(send('one', a, reason), false);
  assert.throws(() => send('one', b, reason), /Event ID conflict/);
  assert.equal(reasonPenalty(replayFeedback(state, 2).reasons, a), 0);
  assert.equal(send('two', b, reason), true);
  const updated = replayFeedback(state, 2);
  assert.ok(updated.hidden.has(a.id));
  assert.ok(reasonPenalty(updated.reasons, a) > 0);
  assert.equal(reasonPenalty(updated.reasons, viewer), 0);
  assert.ok(undoFeedback(state, viewer.id, 'two'));
  assert.equal(reasonPenalty(replayFeedback(state, 2).reasons, a), 0);
});

test('event replay uses the shown revision, does not learn from scroll, and clears taste on reset', () => {
  const viewer = person('v'), a = person('a', 25);
  const state = newFeedbackState(viewer.id);
  const old = delivered(state, 'old', a);
  const edited = person('a', 80, 25, { revision: 2 });
  const send = (id, type, currentTarget = edited, delivery = old) => recordFeedback(state, { id, type },
    { viewer, currentTarget, day: 1, now, delivery });
  send('impression', 'impression');
  assert.equal(replayFeedback(state, 2).model.windows[0].confidence, 0);
  send('save', 'save');
  assert.ok(replayFeedback(state, 2).model.windows[0].traits.sociability.sum < 0);
  assert.throws(() => send('another', 'save', person('a', 80, 25, { blockedIds: ['v'] })), /no longer available/);
  updateLearning(state, false);
  assert.equal(replayFeedback(state, 2).model, undefined);
  assert.throws(() => send('later', 'save'), /stale/);
  const current = delivered(state, 'fresh', edited);
  assert.equal(send('disabled', 'save', edited, current), false);
  assert.equal(send('hide', 'not_my_type', edited, current), true);
  updateLearning(state, true);
  assert.equal(replayFeedback(state, 2).model, undefined);
  assert.ok(replayFeedback(state, 2).hidden.has('a'));
});

test('calendar time alone provides no evidence and confidence caps learned share', () => {
  assert.equal(learnedShare('age-ramp-65', 0, 365), 0);
  assert.equal(learnedShare('fixed-30', 0.01, 40), 0.3);
  assert.equal(learnedShare('gated-55', 0.1, 40), 0.05500000000000001);
  assert.equal(learnedShare('shift-gated-65', 1, 40, true), 0.65);
  assert.equal(learnedShare('shift-gated-65', 1, 40, false), 0.3);
});

