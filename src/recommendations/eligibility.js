export function ageOn(birthDate, now = new Date()) {
  const date = birthDate instanceof Date && Number.isFinite(birthDate.getTime()) ? birthDate.toISOString() : String(birthDate);
  const birth = new Date(`${date.slice(0,10)}T00:00:00Z`);
  let age = now.getUTCFullYear()-birth.getUTCFullYear();
  if (now.getUTCMonth() < birth.getUTCMonth() || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate())) age--;
  return age;
}

function wantsGender(a,b) { const values = a.seekingGenders || []; return values.includes('any') || values.includes(b.genderIdentity); }
function accepts(a,b,now) {
  const p = a.preferences || {}, reasons = [];
  const age = ageOn(b.birthDate,now);
  if (p.hardAge && (age < p.ageMin || age > p.ageMax)) reasons.push('age');
  if (p.hardRegion && p.regions?.length && !p.regions.includes(b.regionCode)) reasons.push('region');
  if (p.hardGoal && p.goals?.length && !p.goals.includes(b.relationshipGoal)) reasons.push('relationship_goal');
  if (!wantsGender(a,b)) reasons.push('gender_preference');
  return reasons;
}

/** Hard constraints apply in both directions; soft scores never affect eligibility. */
export function eligibility(viewer,candidate,{now=new Date(),matchPolicy='limited_active_matches',matchCap=3}={}) {
  const reasons=[];
  if (viewer.id === candidate.id) reasons.push('self');
  for (const person of [viewer,candidate]) {
    const age = ageOn(person.birthDate, now);
    if (!Number.isFinite(age) || age < 18) reasons.push('underage');
    if (person.accountStatus !== 'active' || person.datingStatus !== 'single') reasons.push('unavailable');
  }
  if (!candidate.discoverable) reasons.push('not_discoverable');
  if (viewer.blockedIds?.includes(candidate.id) || candidate.blockedIds?.includes(viewer.id)) reasons.push('blocked');
  const limit = matchPolicy === 'single_active_match' ? 1 : matchPolicy === 'limited_active_matches' ? matchCap : Infinity;
  if ((viewer.activeMatches || 0) >= limit || (candidate.activeMatches || 0) >= limit) reasons.push('match_policy');
  reasons.push(...accepts(viewer,candidate,now).map(x=>`viewer_${x}`), ...accepts(candidate,viewer,now).map(x=>`candidate_${x}`));
  return {eligible: reasons.length === 0, reasons:[...new Set(reasons)]};
}
