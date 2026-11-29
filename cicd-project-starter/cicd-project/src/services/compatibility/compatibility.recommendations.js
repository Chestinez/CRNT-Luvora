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

function personalizedOrder(score, directions, signals) {
  if (!signals) return score;
  const adjusted = directions.map((base, index) => {
    const affinity = signals[index] ?? 0;
    const available = affinity >= 0 ? 1 - base : base;
    return base + 0.3 * affinity * available;
  });
  // Apply only the learned change, preserving the displayed-score ordering at cold start.
  const change = 100 * (reciprocalFit(...adjusted) - reciprocalFit(...directions));
  return score + Math.max(-10, Math.min(10, change));
}

function rankCandidates(rows, learning = []) {
  const byCandidate = new Map();
  for (const row of learning) {
    const signals = byCandidate.get(row.candidate_id) ?? [];
    signals[row.forward ? 0 : 1] = row.affinity;
    byCandidate.set(row.candidate_id, signals);
  }
  return rows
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
      return [
        {
          interestOverlap,
          orderScore: personalizedOrder(
            compatibility.score,
            directions,
            byCandidate.get(p.user_id),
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
    )
    .slice(0, 30)
    .map(({ profile }) => profile);
}

async function recommendations(userId, personalize = false) {
  if (!process.env.DATABASE_URL) throw createError(503, 'Database is not configured.');
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN READ ONLY');
    // This connection is backend-only. Never ship DATABASE_URL to a browser.
    await client.query('SET LOCAL ROLE service_role');
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await applyFaceVerificationOverride(client);
    const { rows } = await client.query('SELECT * FROM public.compatibility_candidate_snapshots()');
    let signals = [];
    if (personalize && rows.length) {
      const result = await client.query('SELECT * FROM public.questionnaire_learning_signals($1)', [
        rows.map(({ candidate }) => candidate.profile.user_id),
      ]);
      signals = result.rows;
    }
    const results = rankCandidates(rows, signals);
    await client.query('COMMIT');
    return results;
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
