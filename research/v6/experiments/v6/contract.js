import { eligibility } from '../../src/recommendations/eligibility.js';
import { scoreStory } from '../../src/recommendations/stories.js';
import { dimensions } from '../v5/domain.js';

const tags = values => Array.isArray(values)
  ? [...new Set(values.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim().toLowerCase()))].sort()
  : [];
const numericTraits = values => Object.fromEntries(dimensions.flatMap(key => {
  const n = values?.[key];
  return typeof n === 'number' && n >= 0 && n <= 100 ? [[key, n]] : [];
}));
const isId = id => typeof id === 'string' && id.length > 0;
const ids = values => Array.isArray(values) ? [...new Set(values.filter(isId))] : [];
const scoreBound = n => typeof n === 'number' && n >= 18 && n <= 120;
const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
};

export function profileContract(raw) {
  if (!isId(raw.id)) throw new TypeError('Expected a stable profile ID');
  const p = raw.preferences ?? {};
  return {
    id: raw.id,
    birthDate: validDate(raw.birthDate) ? raw.birthDate : null,
    genderIdentity: typeof raw.genderIdentity === 'string' ? raw.genderIdentity : null,
    seekingGenders: tags(raw.seekingGenders),
    accountStatus: raw.accountStatus,
    datingStatus: raw.datingStatus,
    discoverable: raw.discoverable === true,
    activeMatches: Number.isSafeInteger(raw.activeMatches) && raw.activeMatches >= 0 ? raw.activeMatches : null,
    regionCode: typeof raw.regionCode === 'string' ? raw.regionCode.toLowerCase() : null,
    relationshipGoal: typeof raw.relationshipGoal === 'string' ? raw.relationshipGoal.toLowerCase() : null,
    traits: numericTraits(raw.traits),
    desiredTraits: numericTraits(raw.desiredTraits),
    interests: tags(raw.interests),
    tags: tags(raw.tags),
    excludedLifestyleTags: tags(raw.excludedLifestyleTags),
    knownLifestyleTags: tags(raw.knownLifestyleTags),
    blockedIds: ids(raw.blockedIds),
    revision: Number.isSafeInteger(raw.revision) && raw.revision > 0 ? raw.revision : 1,
    learningEnabled: raw.learningEnabled === true,
    preferences: {
      hardAge: p.hardAge === true,
      ageMin: scoreBound(p.ageMin) ? p.ageMin : null,
      ageMax: scoreBound(p.ageMax) ? p.ageMax : null,
      hardRegion: p.hardRegion === true,
      regions: tags(p.regions),
      hardGoal: p.hardGoal === true,
      goals: tags(p.goals),
      sharedInterests: p.sharedInterests === true,
    },
  };
}

export function nestedProfileAdapter(row) {
  return profileContract({
    id: row.account.key, birthDate: row.account.dob, accountStatus: row.account.status,
    blockedIds: row.account.blocks, datingStatus: row.dating.status,
    activeMatches: row.dating.activeMatchCount, discoverable: row.dating.visible,
    genderIdentity: row.dating.identity, seekingGenders: row.dating.audience,
    regionCode: row.dating.region, relationshipGoal: row.dating.goal,
    traits: row.description?.dimensions, interests: row.description?.interests,
    tags: row.description?.positiveTags, knownLifestyleTags: row.description?.answeredTags,
    desiredTraits: row.wants?.dimensions, preferences: row.wants?.rules,
    excludedLifestyleTags: row.wants?.excludedTags, revision: row.version,
    learningEnabled: row.personalization?.dating,
  });
}

const exploring = viewer => viewer.accountStatus === 'active' && viewer.datingStatus === 'single'
  && viewer.activeMatches === 0;
const adultActive = (person, now) => person?.accountStatus === 'active' && person.birthDate
  && (() => {
    const birthday = new Date(person.birthDate + 'T00:00:00Z');
    birthday.setUTCFullYear(birthday.getUTCFullYear() + 18);
    return birthday <= now;
  })();
const blocked = (a, b) => a.blockedIds.includes(b.id) || b.blockedIds.includes(a.id);

function validHardRules(viewer, candidate) {
  const p = viewer.preferences;
  if (p.hardAge && (p.ageMin == null || p.ageMax == null || p.ageMin > p.ageMax)) return false;
  if (p.hardRegion && !p.regions.includes(candidate.regionCode)) return false;
  if (p.hardGoal && !p.goals.includes(candidate.relationshipGoal)) return false;
  return viewer.excludedLifestyleTags.every(tag =>
    candidate.knownLifestyleTags.includes(tag) && !candidate.tags.includes(tag));
}

export function mayMatch(viewer, candidate, now) {
  return Boolean(viewer?.birthDate && candidate?.birthDate && viewer.genderIdentity && candidate.genderIdentity
    && exploring(viewer) && exploring(candidate) && viewer.discoverable && candidate.discoverable
    && validHardRules(viewer, candidate) && validHardRules(candidate, viewer)
    && eligibility(viewer, candidate, { now, matchPolicy: 'single_active_match' }).eligible);
}

export function acceptMatch({ request, actorId, profiles, now }) {
  if (request.state !== 'pending' || actorId !== request.to) return null;
  const from = profiles.get(request.from);
  const to = profiles.get(request.to);
  if (!mayMatch(from, to, now)) return null;
  // Synchronous, in-memory transaction for this lab. The database adapter must provide the same guarantee.
  profiles.set(from.id, { ...from, datingStatus: 'matched', activeMatches: 1 });
  profiles.set(to.id, { ...to, datingStatus: 'matched', activeMatches: 1 });
  return { ...request, state: 'accepted' };
}

export function discoveryFilters(settings = {}) {
  return { mutedTypes: tags(settings.mutedTypes), mutedTags: tags(settings.mutedTags) };
}

export function visiblePost({ viewer, post, people, filters, now }) {
  if (!adultActive(viewer, now) || post.status !== 'published' || post.visibility !== 'public'
    || !Number.isFinite(post.publishedAt) || post.publishedAt > +now
    || !['single', 'dating', 'couple'].includes(post.type)
    || filters.mutedTypes.includes(post.type) || post.tags.some(tag => filters.mutedTags.includes(tag))
    || (!exploring(viewer) && post.type === 'single')) return false;
  const author = people.get(post.authorId);
  if (!adultActive(author, now) || blocked(viewer, author)) return false;
  if (post.type !== 'couple' && post.type !== 'dating') return true;
  const pair = post.pair;
  if (pair?.status !== 'confirmed' || !Array.isArray(pair.memberIds) || pair.memberIds.length !== 2
    || new Set(pair.memberIds).size !== 2 || !pair.memberIds.includes(post.authorId)) return false;
  return pair.memberIds.every(id => {
    const member = people.get(id);
    return adultActive(member, now) && !blocked(viewer, member)
      && pair.publishApprovals?.some(approval =>
        approval.personId === id && approval.revision === post.revision && approval.allowed === true);
  });
}

export function coupleComponents(viewer, post, people) {
  if (post.type !== 'couple' || !exploring(viewer) || !post.pair.memberIds.every(id =>
    post.pair.featureApprovals?.some(approval =>
      approval.personId === id && approval.revision === post.revision && approval.allowed === true))) return null;
  const [a, b] = post.pair.memberIds.map(id => people.get(id));
  if (!a || !b) return null;
  const { components } = scoreStory(viewer, a, b);
  if (components.selfSimilarity == null || components.partnerAlignment == null) return null;
  return Math.sqrt(components.selfSimilarity * components.partnerAlignment);
}

export function discoveryScore({ viewer, post, people, contentTopics, strategy = 'combined' }) {
  const matches = post.tags.map(tag => contentTopics.get(tag)).filter(Number.isFinite);
  const topic = matches.length ? matches.reduce((sum, value) => sum + value, 0) / post.tags.length : null;
  const pair = strategy === 'topic' ? null : coupleComponents(viewer, post, people);
  // Compare all strategies on the same 0..1 range. Unknown is neutral.
  if (strategy === 'pair') return pair ?? topic ?? 0.5;
  if (pair == null || topic == null) return topic ?? pair ?? 0.5;
  return 0.45 * pair + 0.45 * topic + 0.10 * Math.min(pair, topic);
}

export function takePage(snapshot, viewer, policyRevision, current, visible, offset, size) {
  if (snapshot.viewerId !== viewer.id || snapshot.policyRevision !== policyRevision) {
    throw new Error('Feed needs a fresh snapshot');
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > snapshot.ids.length
    || !Number.isSafeInteger(size) || size < 1 || size > 50) throw new RangeError('Invalid page');
  const ids = [];
  let index = offset;
  while (index < snapshot.ids.length) {
    const id = snapshot.ids[index];
    const item = current.get(id);
    if (item && visible(viewer, item)) {
      if (ids.length === size) return { ids, next: index };
      ids.push(id);
    }
    index += 1;
  }
  return { ids, next: null };
}

