import { query } from '../db.js';

export async function allProfiles() {
  const [people, traits, desires, interests, blocks, matches] = await Promise.all([
    query(`SELECT u.id,u.account_status,u.is_synthetic,p.*,p.birth_date::text AS birth_date,pp.preferred_age_min,pp.preferred_age_max,pp.preferred_regions,pp.preferred_relationship_goals,pp.hard_age,pp.hard_region,pp.hard_goal
      FROM users u JOIN profiles p ON p.user_id=u.id JOIN partner_preferences pp ON pp.user_id=u.id ORDER BY u.id`),
    query('SELECT user_id,trait_key,score FROM user_traits'),
    query('SELECT user_id,feature_key,desired_value FROM preference_items'),
    query(
      'SELECT ui.user_id,i.name FROM user_interests ui JOIN interests i ON i.id=ui.interest_id',
    ),
    query('SELECT blocker_id,blocked_id FROM blocks'),
    query("SELECT user_low_id,user_high_id FROM connections WHERE status='mutual'"),
  ]);
  const map = new Map(
    people.rows.map((r) => [
      r.id,
      {
        id: r.id,
        displayName: r.display_name,
        birthDate: r.birth_date,
        genderIdentity: r.gender_identity,
        seekingGenders: r.seeking_genders,
        regionCode: r.region_code,
        bio: r.bio,
        relationshipGoal: r.relationship_goal,
        datingStatus: r.dating_status,
        discoverable: r.is_discoverable,
        accountStatus: r.account_status,
        isSynthetic: r.is_synthetic,
        allowPersonalization: r.allow_behavioural_personalization,
        preferences: {
          ageMin: r.preferred_age_min,
          ageMax: r.preferred_age_max,
          regions: r.preferred_regions,
          goals: r.preferred_relationship_goals,
          hardAge: r.hard_age,
          hardRegion: r.hard_region,
          hardGoal: r.hard_goal,
          sharedInterests: true,
        },
        traits: {},
        desiredTraits: {},
        interests: [],
        blockedIds: [],
        activeMatches: 0,
      },
    ]),
  );
  for (const r of traits.rows)
    if (map.has(r.user_id)) map.get(r.user_id).traits[r.trait_key] = Number(r.score);
  for (const r of desires.rows)
    if (map.has(r.user_id))
      map.get(r.user_id).desiredTraits[r.feature_key] = Number(r.desired_value);
  for (const r of interests.rows) if (map.has(r.user_id)) map.get(r.user_id).interests.push(r.name);
  for (const r of blocks.rows)
    if (map.has(r.blocker_id)) map.get(r.blocker_id).blockedIds.push(r.blocked_id);
  for (const r of matches.rows) {
    if (map.has(r.user_low_id)) map.get(r.user_low_id).activeMatches++;
    if (map.has(r.user_high_id)) map.get(r.user_high_id).activeMatches++;
  }
  return map;
}

export async function learnedFor(viewerId) {
  const { rows } = await query(
    "SELECT feature_key,long_term_value FROM learned_preference_features WHERE user_id=$1 AND model_context='romantic'",
    [viewerId],
  );
  return Object.fromEntries(rows.map((r) => [r.feature_key, Number(r.long_term_value)]));
}
