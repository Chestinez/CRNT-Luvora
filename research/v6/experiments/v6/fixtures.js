import { profileContract } from './contract.js';

export const now = new Date('2026-06-01T12:00:00Z');
export const tagFor = sociability => sociability < 50 ? 'quiet_evenings' : 'lively_events';

export function rawProfile(id, sociability = 25, desired = 75, options = {}) {
  return {
    id, birthDate: '1999-05-15', accountStatus: 'active', datingStatus: 'single', activeMatches: 0,
    discoverable: true, genderIdentity: 'person', seekingGenders: ['any'], regionCode: 'central',
    relationshipGoal: 'long-term', traits: { sociability, communication: 70, planning: 65 },
    desiredTraits: { sociability: desired, communication: 70, planning: 65 },
    tags: [tagFor(sociability)], knownLifestyleTags: ['quiet_evenings', 'lively_events'],
    preferences: { ageMin: 21, ageMax: 40, hardAge: true, goals: ['long-term'], hardGoal: true },
    revision: 1, learningEnabled: true, ...options,
  };
}
export const person = (...args) => profileContract(rawProfile(...args));

export function nestedShape(flat) {
  return {
    account: { key: flat.id, dob: flat.birthDate, status: flat.accountStatus, blocks: flat.blockedIds },
    dating: { status: flat.datingStatus, activeMatchCount: flat.activeMatches, visible: flat.discoverable,
      identity: flat.genderIdentity, audience: flat.seekingGenders, region: flat.regionCode, goal: flat.relationshipGoal },
    description: { dimensions: flat.traits, interests: flat.interests, positiveTags: flat.tags,
      answeredTags: flat.knownLifestyleTags },
    wants: { dimensions: flat.desiredTraits, rules: flat.preferences, excludedTags: flat.excludedLifestyleTags },
    personalization: { dating: flat.learningEnabled }, version: flat.revision,
  };
}

export function couplePost(id, a, b, topics, options = {}) {
  const approvals = [a.id, b.id].map(personId => ({ personId, revision: 1, allowed: true }));
  return {
    id, authorId: a.id, tags: topics, publishedAt: +now - 1000, type: 'couple', revision: 1,
    status: 'published', visibility: 'public', pair: { status: 'confirmed', memberIds: [a.id, b.id],
      publishApprovals: approvals, featureApprovals: approvals }, ...options,
  };
}

