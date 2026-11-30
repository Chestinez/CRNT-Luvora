'use strict';

const createError = require('http-errors');
const pool = require('../../db/pool');
const { applyFaceVerificationOverride } = require('../../db/dev-face-verification');
const {
  calculatePairFit,
  reciprocalFit,
  reciprocalEligibility,
  profileMatchContext,
} = require('./compatibility.scoring');
const recommendationLimit = 30;

function statedPreferenceAdjustment(viewer, candidate) {
  // Missing profile preferences are neutral. Support both directions without changing quiz scores.
  const fit = reciprocalFit(viewer.stated_fit ?? 0.5, candidate.stated_fit ?? 0.5);
  return 6 * (fit - 0.5);
}

function personalizedOrder(score, directions, signals = [], interestBoost) {
  const adjusted = directions.map((base, index) => {
    const affinity = signals[index] ?? 0;
    const available = affinity >= 0 ? 1 - base : base;
    return base + 0.3 * affinity * available;
  });
  // Apply only the learned change, preserving the displayed-score ordering at cold start.
  const change = 100 * (reciprocalFit(...adjusted) - reciprocalFit(...directions));
  return score + Math.max(-10, Math.min(10, change + interestBoost));
}

function averageOverlap(tags, recent) {
  return (
    recent.reduce((sum, earlier) => {
      const shared = [...tags].filter((tag) => earlier.has(tag)).length;
      return sum + shared / (tags.size + earlier.size - shared);
    }, 0) / recent.length
  );
}

function addNearTieVariety(ranked) {
  // Reserve at most one slot after the four strongest recommendations.
  const slot = 4;
  const anchor = ranked[slot];
  if (!anchor?.interests.size) return;
  const recent = ranked
    .slice(0, slot)
    .map(({ interests }) => interests)
    .filter((tags) => tags.size);
  if (recent.length < 2) return;
  let bestOverlap = averageOverlap(anchor.interests, recent) - 0.2;
  let winner = slot;
  for (let index = slot + 1; index < Math.min(recommendationLimit, ranked.length); index++) {
    const candidate = ranked[index];
    if (anchor.orderScore - candidate.orderScore > 3) break;
    if (!candidate.interests.size) continue;
    const overlap = averageOverlap(candidate.interests, recent);
    if (overlap <= bestOverlap && (winner === slot || overlap < bestOverlap)) {
      winner = index;
      bestOverlap = overlap;
    }
  }
  if (winner !== slot) ranked.splice(slot, 0, ...ranked.splice(winner, 1));
}

function rankCandidates(rows, learning = [], { selectedInterests = [], variety = false } = {}) {
  const selected = new Set(selectedInterests);
  const byCandidate = new Map();
  for (const row of learning) {
    const signals = byCandidate.get(row.candidate_id) ?? [];
    signals[row.forward ? 0 : 1] = row.affinity;
    byCandidate.set(row.candidate_id, signals);
  }
  const ranked = rows
    .flatMap(({ viewer, candidate }) => {
      if (!reciprocalEligibility(viewer, candidate)) return [];
      const { compatibility, directions } = calculatePairFit(
        viewer.assessment,
        candidate.assessment,
      );
      if (compatibility.status !== 'ready') return [];
      const { sharedInterests, interestOverlap, sharedGoal } = profileMatchContext(
        viewer,
        candidate,
      );
      // Explicit public field allowlist. Never serialize a database snapshot.
      const p = candidate.profile;
      const interests = new Set(p.interests ?? []);
      const topicBoost = [...interests].some((interest) => selected.has(interest)) ? 3 : 0;
      return [
        {
          interests,
          interestOverlap,
          orderScore: personalizedOrder(
            compatibility.score + statedPreferenceAdjustment(viewer, candidate),
            directions,
            byCandidate.get(p.user_id),
            topicBoost,
          ),
          profile: {
            is_saved: candidate.is_saved === true,
            user_id: p.user_id,
            display_name: p.display_name,
            age_years: p.age_years,
            bio: p.bio,
            gender: p.gender,
            pronouns: p.pronouns,
            mbti_type: p.mbti_type,
            zodiac_sign: p.zodiac_sign,
            region_code: p.region_code,
            relationship_goal: p.relationship_goal,
            interests: p.interests,
            has_primary_photo: Boolean(p.primary_photo_path),
            compatibility,
            shared_interests: sharedInterests,
            shared_goal: sharedGoal,
          },
        },
      ];
    })
    .sort(
      (a, b) =>
        b.orderScore - a.orderScore ||
        b.interestOverlap - a.interestOverlap ||
        a.profile.user_id.localeCompare(b.profile.user_id),
    );
  if (variety) addNearTieVariety(ranked);
  return ranked.slice(0, recommendationLimit).map(({ profile }) => profile);
}

async function recommendations(userId, personalize = false, withDeck = false) {
  if (!process.env.DATABASE_URL) throw createError(503, 'Database is not configured.');
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query(withDeck ? 'BEGIN' : 'BEGIN READ ONLY');
    // This connection is backend-only. Never ship DATABASE_URL to a browser.
    await client.query('SET LOCAL ROLE service_role');
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await applyFaceVerificationOverride(client);
    const { rows } = await client.query(
      `SELECT viewer, candidate,
        to_regprocedure('public.questionnaire_mbti_similarities(uuid[])') IS NOT NULL AS mbti_available
      FROM public.compatibility_candidate_snapshots()`,
    );
    let signals = [];
    let state;
    if (personalize && rows.length) {
      const feedback = await client.query('SELECT * FROM public.profile_interest_feedback_state()');
      state = feedback.rows[0];
      if (state?.enabled) {
        const result = await client.query(
          'SELECT * FROM public.questionnaire_learning_signals($1)',
          [rows.map(({ candidate }) => candidate.profile.user_id)],
        );
        signals = result.rows;
      }
    }
    const selectedInterests = state?.interests ?? [];
    const variety = signals.some(({ affinity }) => affinity !== 0) || selectedInterests.length > 0;
    const profiles = rankCandidates(rows, signals, { selectedInterests, variety });
    if (profiles.length && rows[0]?.mbti_available) {
      const { rows: comparisons } = await client.query(
        'SELECT * FROM public.questionnaire_mbti_similarities($1)',
        [profiles.map(({ user_id }) => user_id)],
      );
      const byId = new Map(
        comparisons.map(({ candidate_id, similarity }) => [candidate_id, similarity]),
      );
      for (const profile of profiles) {
        if (byId.has(profile.user_id)) profile.mbti_similarity = byId.get(profile.user_id);
      }
    }
    let deck = null;
    if (withDeck && state?.enabled && profiles.length) {
      const issued = await client.query(
        'SELECT public.issue_profile_recommendation_deck($1, $2) AS deck',
        [profiles.map(({ user_id }) => user_id), variety],
      );
      deck = issued.rows[0].deck;
    }
    await client.query('COMMIT');
    return withDeck
      ? { profiles, feedback: deck ? { deck, interests: selectedInterests } : null }
      : profiles;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

module.exports = { recommendations, rankCandidates };
