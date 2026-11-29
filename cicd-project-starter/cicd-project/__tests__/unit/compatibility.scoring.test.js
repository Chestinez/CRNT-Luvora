const { QUESTIONS } = require('../../src/data/compatibilityQuestions');
const {
  calculateCompatibility,
  reciprocalEligibility,
} = require('../../src/services/compatibility/compatibility.scoring');
const {
  rankCandidates,
} = require('../../src/services/compatibility/compatibility.recommendations');
function completed() {
  return {
    questionnaire_version: 'compatibility-v1',
    core_completed_at: '2026-11-17',
    revision: 1,
    answers: Object.fromEntries(QUESTIONS.map((q) => [q.id, [q.options[0].value]])),
    partner_preferences: {},
    skipped_question_ids: [],
  };
}
function member(id = 'a') {
  return {
    profile: {
      user_id: id,
      display_name: 'Member',
      age_years: 25,
      gender: 'woman',
      region_code: 'SG',
      relationship_goal: 'serious',
    },
    preferences: {},
    assessment: completed(),
  };
}
test('same complete answers score 100 with five category breakdowns', () => {
  const result = calculateCompatibility(completed(), completed());
  expect(result.score).toBe(100);
  expect(result.shared).toBe(15);
  expect(result.breakdown).toHaveLength(5);
});
test('incomplete or corrupt assessments never receive percentages', () => {
  expect(calculateCompatibility(null, completed()).score).toBeNull();
  const a = completed();
  delete a.answers['goals-01'];
  expect(calculateCompatibility(a, completed()).score).toBeNull();
  a.answers['goals-01'] = ['invalid'];
  expect(calculateCompatibility(a, completed()).score).toBeNull();
});
test('ordered answers receive partial credit and scores are symmetric', () => {
  const a = completed();
  const b = completed();
  b.answers['goals-02'] = ['steady'];
  const ab = calculateCompatibility(a, b);
  expect(ab.score).toBe(95);
  expect(calculateCompatibility(b, a)).toEqual(ab);
});
test('multi-select uses overlap instead of option count', () => {
  const a = completed();
  const b = completed();
  a.answers['interests-01'] = ['music', 'travel'];
  b.answers['interests-01'] = ['music', 'cooking'];
  expect(calculateCompatibility(a, b).score).toBe(98);
});
test('explicit partner preference supports complementary answers', () => {
  const a = completed();
  const b = completed();
  b.answers['goals-01'] = ['exploring'];
  const baseline = calculateCompatibility(a, b).score;
  a.partner_preferences['goals-01'] = {
    accepted: ['exploring'],
    importance: 3,
    dealbreaker: false,
  };
  expect(calculateCompatibility(a, b).score).toBeGreaterThan(baseline);
});
test('reciprocal fit weighs each person equally when one has a stronger preference', () => {
  const a = completed();
  const b = completed();
  a.partner_preferences['goals-01'] = {
    accepted: ['exploring'],
    importance: 3,
    dealbreaker: false,
  };
  // Goals fit is 2/5 in one direction and 1 in reverse. Total fit is 0.82 and 1.
  const result = calculateCompatibility(a, b);
  expect(result.score).toBe(90);
  expect(result.breakdown[0]).toMatchObject({ category: 'goals', score: 57 });
  expect(calculateCompatibility(b, a)).toEqual(result);
});
test('a one-sided fit cannot compensate for the other person having zero fit', () => {
  const a = completed();
  const b = completed();
  for (const question of QUESTIONS) {
    a.partner_preferences[question.id] = {
      accepted: [question.options[1].value],
      importance: 1,
      dealbreaker: false,
    };
  }
  expect(calculateCompatibility(a, b)).toMatchObject({ status: 'ready', score: 0, shared: 15 });
});
test('dealbreakers exclude in either direction', () => {
  const a = completed();
  const b = completed();
  a.partner_preferences['goals-01'] = { accepted: ['casual'], importance: 3, dealbreaker: true };
  expect(calculateCompatibility(a, b).status).toBe('excluded');
  expect(calculateCompatibility(b, a).status).toBe('excluded');
});
test('ignoring every question returns no fabricated score', () => {
  const a = completed();
  for (const q of QUESTIONS)
    a.partner_preferences[q.id] = {
      accepted: [q.options[0].value],
      importance: 0,
      dealbreaker: false,
    };
  expect(calculateCompatibility(a, a).score).toBeNull();
  expect(calculateCompatibility(a, completed()).score).toBeNull();
});
test('reciprocal age, gender, region and goal filters are enforced', () => {
  const a = member();
  const b = member('b');
  expect(reciprocalEligibility(a, b)).toBe(true);
  for (const preference of [
    { min_age: 30 },
    { preferred_genders: ['man'] },
    { hard_region: true, preferred_regions: ['MY'] },
    { hard_goal: true, preferred_relationship_goals: ['casual'] },
  ]) {
    b.preferences = preference;
    expect(reciprocalEligibility(a, b)).toBe(false);
    expect(reciprocalEligibility(b, a)).toBe(false);
  }
});
test('distance limits cannot be silently satisfied without coordinates', () => {
  const a = member();
  const b = member('b');
  b.preferences.max_distance_km = 10;
  expect(reciprocalEligibility(a, b)).toBe(false);
});
test('profile eligibility matches saved choices case-insensitively in both directions', () => {
  const a = member();
  const b = member('b');
  a.preferences = {
    preferred_genders: [' Woman '],
    hard_region: true,
    preferred_regions: [' sg '],
    hard_goal: true,
    preferred_relationship_goals: [' SERIOUS '],
  };
  expect(reciprocalEligibility(a, b)).toBe(true);
  expect(reciprocalEligibility(b, a)).toBe(true);
  delete b.profile.region_code;
  expect(reciprocalEligibility(a, b)).toBe(false);
});
test('ranked output excludes private raw answers and preferences', () => {
  const viewer = member();
  const candidate = member('b');
  candidate.profile.private_secret = 'private';
  const rows = rankCandidates([{ viewer, candidate }]);
  expect(rows).toHaveLength(1);
  expect(rows[0].compatibility.score).toBe(100);
  expect(JSON.stringify(rows)).not.toMatch(
    /partner_preferences|private_secret|"answers"|"preferences"/,
  );
});
test('excluded and incomplete candidates are absent from recommendations', () => {
  const viewer = member();
  const candidate = member('b');
  candidate.assessment.core_completed_at = null;
  expect(rankCandidates([{ viewer, candidate }])).toEqual([]);
});
test('publishing or skipping MBTI has no effect on questionnaire order or scores', () => {
  const viewer = member();
  const first = member('b');
  const second = member('c');
  second.assessment.answers['goals-02'] = ['steady'];
  const rows = [first, second].map((candidate) => ({ viewer, candidate }));
  const ranks = () =>
    rankCandidates(rows).map(({ user_id, compatibility }) => [user_id, compatibility.score]);
  expect(ranks()).toEqual([
    ['b', 100],
    ['c', 95],
  ]);
  viewer.profile.mbti_type = 'INFJ';
  second.profile.mbti_type = 'INFJ';
  expect(ranks()).toEqual([
    ['b', 100],
    ['c', 95],
  ]);
});

test('shared profile interests break questionnaire ties without changing the score', () => {
  const viewer = member();
  viewer.profile.interests = ['hiking', 'coffee'];
  const lowerOverlap = member('b');
  lowerOverlap.profile.interests = ['coffee', 'reading'];
  const higherOverlap = member('c');
  higherOverlap.profile.interests = ['COFFEE', 'hiking', 'Hiking'];
  const rows = [lowerOverlap, higherOverlap].map((candidate) => ({ viewer, candidate }));
  const [first, second] = rankCandidates(rows);
  expect([first.user_id, second.user_id]).toEqual(['c', 'b']);
  expect(first.compatibility.score).toBe(second.compatibility.score);
  expect(first.shared_interests).toEqual(['coffee', 'hiking']);
  expect(first.shared_goal).toBe(true);
  expect(first).not.toHaveProperty('interestOverlap');
  higherOverlap.assessment.answers['goals-02'] = ['steady'];
  expect(rankCandidates(rows)[0].user_id).toBe('b');
});

test('missing and opted-out profile data contributes no interest tie-break', () => {
  const viewer = member();
  viewer.profile.interests = ['hiking'];
  viewer.profile.relationship_goal = '  ';
  const noInterests = member('b');
  const optedOut = member('c');
  optedOut.profile.interests = ['hiking'];
  optedOut.preferences.use_shared_interests = false;
  const rows = [optedOut, noInterests].map((candidate) => ({ viewer, candidate }));
  expect(
    rankCandidates(rows).map(({ user_id, shared_interests, shared_goal }) => [
      user_id,
      shared_interests,
      shared_goal,
    ]),
  ).toEqual([
    ['b', [], false],
    ['c', [], false],
  ]);
});

test('For You changes tied order using learned fit while retaining the questionnaire scores', () => {
  const viewer = member();
  const first = member('b');
  const second = member('c');
  first.assessment.answers['goals-02'] = ['steady'];
  second.assessment.answers['goals-02'] = ['steady'];
  const candidates = [first, second].map((candidate) => ({ viewer, candidate }));
  const signals = [
    { candidate_id: 'c', forward: true, affinity: 0.6 },
    { candidate_id: 'c', forward: false, affinity: 0.3 },
  ];
  expect(rankCandidates(candidates).map(({ user_id }) => user_id)).toEqual(['b', 'c']);
  const ranked = rankCandidates(candidates, signals);
  expect(ranked.map(({ user_id, compatibility }) => [user_id, compatibility.score])).toEqual([
    ['c', 95],
    ['b', 95],
  ]);
  expect(ranked[0]).not.toHaveProperty('orderScore');
  expect(ranked[0]).not.toHaveProperty('directions');

  second.assessment.partner_preferences['goals-01'] = {
    accepted: ['casual'],
    importance: 3,
    dealbreaker: true,
  };
  expect(rankCandidates(candidates, signals).map(({ user_id }) => user_id)).toEqual(['b']);
});

test('chosen interests boost a matching profile once and preserve its displayed score', () => {
  const viewer = member();
  const first = member('b');
  const second = member('c');
  second.profile.interests = ['hiking', 'climbing'];
  const candidates = [first, second].map((candidate) => ({ viewer, candidate }));
  const rank = (selectedInterests) =>
    rankCandidates(candidates, [], { selectedInterests }).map(({ user_id, compatibility }) => [
      user_id,
      compatibility.score,
    ]);
  expect(rank([])).toEqual([
    ['b', 100],
    ['c', 100],
  ]);
  expect(rank(['hiking', 'climbing'])).toEqual([
    ['c', 100],
    ['b', 100],
  ]);
  second.assessment.answers['goals-02'] = ['steady'];
  expect(rank(['hiking', 'climbing'])).toEqual([
    ['b', 100],
    ['c', 95],
  ]);
});

test('near-tie variety exposes a different interest once without changing the first four or eligibility', () => {
  const viewer = member();
  const candidates = 'bcdefghij'.split('').map((id) => {
    const candidate = member(id);
    candidate.profile.interests = id < 'g' ? ['hiking', 'coffee'] : ['reading', 'art'];
    return { viewer, candidate };
  });
  const [, , , , , varied, excluded, distant] = candidates;
  excluded.candidate.assessment.partner_preferences['goals-01'] = {
    accepted: ['casual'],
    importance: 3,
    dealbreaker: true,
  };
  distant.candidate.assessment.answers['goals-02'] = ['steady'];
  distant.candidate.profile.interests = ['cooking'];
  const ids = (rank) => rank.map(({ user_id }) => user_id).join('');
  expect(ids(rankCandidates(candidates))).toBe('bcdefgji');
  const learning = [{ candidate_id: 'f', forward: true, affinity: 0.4 }];
  expect(ids(rankCandidates(candidates, learning))).toBe('bcdefgji');
  expect(ids(rankCandidates(candidates, learning, { variety: true }))).toBe('bcdegfji');
  varied.candidate.assessment.answers['goals-02'] = ['steady'];
  candidates.at(-1).candidate.profile.interests = [];
  expect(ids(rankCandidates(candidates, learning, { variety: true })).slice(0, 5)).toBe('bcdef');
});

test('the first ten can recover from a preference change when similar profiles dominate', () => {
  const viewer = member('viewer');
  viewer.profile.interests = ['hiking', 'coffee'];
  const candidates = [...'abcdefghijkl'].map((id) => {
    const candidate = member(id);
    candidate.assessment.answers['goals-02'] = ['steady'];
    candidate.profile.interests = ['f', 'l'].includes(id)
      ? ['reading', 'art']
      : ['hiking', 'coffee'];
    return { viewer, candidate };
  });
  const previousLikes = candidates
    .filter(({ candidate }) => candidate.profile.interests.includes('hiking'))
    .map(({ candidate }) => ({
      candidate_id: candidate.profile.user_id,
      forward: true,
      affinity: 0.18,
    }));
  const visibleReaders = (ranked, count) =>
    ranked.slice(0, count).filter(({ interests }) => interests.includes('reading'));

  expect(visibleReaders(rankCandidates(candidates), 10)).toHaveLength(0);
  expect(visibleReaders(rankCandidates(candidates, previousLikes), 10)).toHaveLength(0);
  const varied = rankCandidates(candidates, previousLikes, { variety: true });
  expect(visibleReaders(varied, 5).map(({ user_id }) => user_id)).toEqual(['f']);
  const afterFeedback = rankCandidates(candidates, previousLikes, {
    selectedInterests: ['reading'],
    variety: true,
  });
  expect(visibleReaders(afterFeedback, 5).map(({ user_id }) => user_id)).toEqual(['f', 'l']);
});
