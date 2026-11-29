'use strict';

const {
  QUESTIONS,
  CATEGORIES,
  QUESTIONNAIRE_VERSION,
} = require('../../data/compatibilityQuestions');
const { validateAssessment } = require('./compatibility.validation');

// Product heuristics, not psychometric or relationship-success probabilities.
const ordered = {
  'goals-02': ['slow', 'steady', 'fast'],
  'communication-02': ['frequent', 'daily', 'fewdays'],
  'lifestyle-03': ['budget', 'occasional', 'experiences'],
  'lifestyle-04': ['structured', 'some', 'spontaneous'],
  'interests-04': ['often', 'sometimes', 'rarely'],
  'values-01': ['lots', 'balance', 'together'],
  'values-03': ['close', 'some', 'private'],
};
const flexible = new Set(['flexible', 'mix', 'varies', 'depends', 'discuss', 'situational']);

function validCompleted(assessment) {
  if (!assessment?.core_completed_at || assessment.questionnaire_version !== QUESTIONNAIRE_VERSION)
    return false;
  try {
    validateAssessment({
      revision: assessment.revision,
      action: 'complete',
      answers: assessment.answers,
      partnerPreferences: assessment.partner_preferences,
      skippedQuestionIds: assessment.skipped_question_ids,
    });
    return true;
  } catch {
    return false;
  }
}

function similarity(question, first, second) {
  if (question.maxSelections > 1) {
    const union = new Set([...first, ...second]);
    return first.filter((value) => second.includes(value)).length / union.size;
  }
  const [a] = first;
  const [b] = second;
  if (a === b) return 1;
  if (flexible.has(a) || flexible.has(b)) return 0.75;
  const scale = ordered[question.id];
  if (scale?.includes(a) && scale.includes(b)) {
    return 1 - Math.abs(scale.indexOf(a) - scale.indexOf(b)) / (scale.length - 1);
  }
  return 0;
}

function reciprocalFit(first, second) {
  if (first === null || second === null) return first ?? second;
  return first + second > 0 ? (2 * first * second) / (first + second) : 0;
}

function calculatePairFit(first, second) {
  const unavailable = { score: null, status: 'incomplete', breakdown: [], shared: 0 };
  if (!validCompleted(first) || !validCompleted(second)) return { compatibility: unavailable };
  const totals = Object.fromEntries(
    Object.keys(CATEGORIES).map((key) => [
      key,
      {
        directions: [
          { sum: 0, weight: 0 },
          { sum: 0, weight: 0 },
        ],
        count: 0,
      },
    ]),
  );
  let shared = 0;
  for (const question of QUESTIONS) {
    const a = first.answers[question.id];
    const b = second.answers[question.id];
    const pa = first.partner_preferences[question.id];
    const pb = second.partner_preferences[question.id];
    // Unknown answers cannot satisfy a hard requirement. Do not reveal which one.
    if (
      [
        { preference: pa, answer: b },
        { preference: pb, answer: a },
      ].some(
        ({ preference, answer }) =>
          preference?.dealbreaker &&
          (!answer?.length || !answer.every((value) => preference.accepted.includes(value))),
      )
    )
      return { compatibility: { ...unavailable, status: 'excluded' } };
    if (!a?.length || !b?.length) continue;
    const baseline = similarity(question, a, b);
    const total = totals[question.category];
    const preferences = [
      [pa, b],
      [pb, a],
    ];
    for (const [index, [preference, answer]] of preferences.entries()) {
      const weight = preference?.importance ?? 1;
      const score = preference
        ? answer.filter((value) => preference.accepted.includes(value)).length / answer.length
        : baseline;
      total.directions[index].sum += weight * score;
      total.directions[index].weight += weight;
    }
    if ((pa?.importance ?? 1) + (pb?.importance ?? 1) > 0) {
      total.count += 1;
      shared += 1;
    }
  }
  const fits = Object.fromEntries(
    Object.entries(totals).map(([key, { directions }]) => [
      key,
      directions.map(({ sum, weight }) => (weight ? sum / weight : null)),
    ]),
  );
  const breakdown = Object.entries(CATEGORIES).map(([key, category]) => {
    const score = reciprocalFit(...fits[key]);
    return {
      category: key,
      label: category.label,
      weight: category.weight,
      score: score === null ? null : Math.round(100 * score),
      shared: totals[key].count,
    };
  });
  // Require evidence across every category; importance=0 can remove evidence.
  if (shared < 10 || breakdown.some((item) => item.shared < 2))
    return { compatibility: { ...unavailable, shared } };
  const directions = [0, 1].map((direction) => {
    let sum = 0;
    let weight = 0;
    // Redistribute a category's weight if this member skipped its importance entirely.
    for (const [key, category] of Object.entries(CATEGORIES)) {
      const fit = fits[key][direction];
      if (fit === null) continue;
      sum += category.weight * fit;
      weight += category.weight;
    }
    return weight ? sum / weight : null;
  });
  if (directions.includes(null)) return { compatibility: { ...unavailable, shared } };
  // Agreement should be mutual. A high score from one side should not hide a poor fit on the other.
  const score = Math.round(100 * reciprocalFit(...directions));
  return { compatibility: { score, status: 'ready', breakdown, shared }, directions };
}

function calculateCompatibility(first, second) {
  return calculatePairFit(first, second).compatibility;
}

function normalizeProfileValue(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function includesProfileValue(values, value) {
  const normalized = normalizeProfileValue(value);
  return Boolean(
    normalized && values?.some((choice) => normalizeProfileValue(choice) === normalized),
  );
}

function accepts(profile, preferences, other) {
  if (!profile || !other || !Number.isFinite(other.age_years) || other.age_years < 18) return false;
  const p = preferences || {};
  if (p.preferred_genders?.length && !includesProfileValue(p.preferred_genders, other.gender))
    return false;
  if (
    p.hard_age !== false &&
    (other.age_years < (p.min_age ?? 18) || other.age_years > (p.max_age ?? 120))
  )
    return false;
  if (p.hard_region && !includesProfileValue(p.preferred_regions, other.region_code)) return false;
  if (p.hard_goal && !includesProfileValue(p.preferred_relationship_goals, other.relationship_goal))
    return false;
  // No coordinates exist in the current schema. Never pretend to satisfy distance.
  if (p.max_distance_km != null) return false;
  return true;
}

function reciprocalEligibility(first, second) {
  return (
    accepts(first.profile, first.preferences, second.profile) &&
    accepts(second.profile, second.preferences, first.profile)
  );
}

function profileMatchContext(first, second) {
  const goal = normalizeProfileValue(first.profile.relationship_goal);
  const sharedGoal = Boolean(
    goal && goal === normalizeProfileValue(second.profile.relationship_goal),
  );
  if (
    first.preferences?.use_shared_interests === false ||
    second.preferences?.use_shared_interests === false
  ) {
    return { sharedInterests: [], interestOverlap: 0, sharedGoal };
  }

  const a = new Set((first.profile.interests ?? []).map(normalizeProfileValue).filter(Boolean));
  const b = new Set((second.profile.interests ?? []).map(normalizeProfileValue).filter(Boolean));
  const sharedInterests = [...a].filter((interest) => b.has(interest)).sort();
  const totalInterests = a.size + b.size - sharedInterests.length;
  return {
    sharedInterests,
    interestOverlap: totalInterests ? sharedInterests.length / totalInterests : 0,
    sharedGoal,
  };
}

module.exports = {
  calculateCompatibility,
  calculatePairFit,
  reciprocalFit,
  reciprocalEligibility,
  profileMatchContext,
};
