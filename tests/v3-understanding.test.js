import test from 'node:test';
import assert from 'node:assert/strict';
import { ruleSuggestions } from '../src/profile-understanding.js';
import { eligibility } from '../src/recommendations/eligibility.js';

test('an explicit subject overrides the section and negation stays negative', () => {
  assert.deepEqual(ruleSuggestions('I love hiking.', 'desired').map(row => row.role), ['self']);
  assert.deepEqual(ruleSuggestions('I want someone outgoing.', 'self').map(row => row.role), ['desired']);
  assert.deepEqual(ruleSuggestions("I don't want to live with a dog.", 'self').map(row => row.value), ['no']);
});

test('invalid and underage dates cannot bypass matching eligibility', () => {
  const base = { accountStatus: 'active', datingStatus: 'single', discoverable: true, seekingGenders: ['any'] };
  const viewer = { ...base, id: 'viewer', birthDate: '1990-11-01' };
  const now = new Date('2026-11-06T00:00:00Z');
  for (const birthDate of ['invalid', new Date('2012-01-01T00:00:00Z')]) {
    const result = eligibility(viewer, { ...base, id: 'candidate', birthDate }, { now });
    assert.ok(result.reasons.includes('underage'));
  }
});
