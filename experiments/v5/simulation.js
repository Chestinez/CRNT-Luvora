import { canRank, hash, random, snapshot } from './domain.js';

const groups = [
  ['quiet_evenings','soft_spoken'], ['lively_events'], ['outdoors'], ['creative_hobbies'], ['introverted','calm_under_pressure'],
];
const number = (seed, a, b, t) => {
  let h = seed ^ Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca77) ^ Math.imul(t + 1, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
};
const scen = ['steady','shift','curiosity','multi','sparse','cold','explicit_edit','profile_edit','new','missing'];
const clamp = x => Math.max(0, Math.min(1, x));

export function createWorld({ size, seed, mechanism }) {
  const rng = random(seed);
  const publicProfiles = Array.from({ length: size }, (_, id) => {
    const group = id % groups.length;
    const scenario = scen[Math.floor(id / groups.length) % scen.length];
    const age = 20 + Math.floor(rng() * 16);
    const value = () => 10 + Math.floor(rng() * 81);
    return { id, group, scenario, displayName: 'Fictional person ' + (id + 1),
      birthDate: (2026 - age) + '-01-01', accountStatus: 'active', datingStatus: 'single',
      discoverable: true, genderIdentity: 'nonbinary', seekingGenders: ['any'], regionCode: id % 2 ? 'east' : 'west',
      blockedIds: id % 23 === 0 ? [(id + 1) % size] : [], activeMatches: 0, relationshipGoal: 'long-term',
      preferences: { ageMin: id % 7 ? 20 : 26, ageMax: 38, hardAge: true, sharedInterests: true, goals: ['long-term'] },
      traits: scenario === 'missing' ? {} : { sociability: group === 0 ? 22 : group === 1 ? 80 : value(),
        communication: value(), planning: value() },
      desiredTraits: { sociability: value(), communication: value(), planning: value() },
      interests: ['interest-' + Math.floor(rng() * 7), 'interest-' + Math.floor(rng() * 7)],
      tags: groups[group], revision: 1, dealbreakers: id % 19 ? [] : ['lively_events'],
      joined: scenario === 'new' ? 50 : 0,
    };
  });
  const secret = publicProfiles.map(p => ({ preference: Math.floor(rng() * 5), affinity: Math.floor(rng() * 7),
    response: rng(), appeal: rng(), trueGroup: p.group }));
  const revision = (profile, day) => {
    if (profile.scenario === 'profile_edit' && day >= 48) {
      const group = (profile.group + 1) % 5;
      return { ...profile, group, tags: groups[group], traits: { ...profile.traits, sociability: 100 - profile.traits.sociability }, revision: 2 };
    }
    if (profile.scenario === 'explicit_edit' && day >= 50) {
      return { ...profile, desiredTraits: { ...profile.desiredTraits, sociability: 25 }, revision: 2 };
    }
    return profile;
  };
  const profilesAt = day => publicProfiles.filter(p => p.joined <= day).map(p => revision(p, day));
  function attraction(viewer, target, day) {
    const v = secret[viewer.id], c = secret[target.id];
    let wanted = v.preference;
    if (viewer.scenario === 'shift') wanted = day < 43 ? 1 : 0;
    if (viewer.scenario === 'curiosity') wanted = day >= 43 && day < 49 ? 0 : 1;
    const typeFit = viewer.scenario === 'multi' ? Number([wanted, (wanted + 2) % 5].includes(target.group))
      : Number(target.group === wanted);
    const latentFit = Number(v.affinity === c.affinity);
    const distance = Math.abs((target.traits.sociability ?? 50) - (viewer.desiredTraits.sociability ?? 50));
    const stated = distance <= 22 ? 1 : distance <= 45 ? 0.5 : 0;
    const pairQuirk = number(seed, viewer.id, target.id, 211) * 0.27;
    const formula = mechanism === 'stated' ? [0.39,0.13,0.08,0.06] :
      mechanism === 'latent' ? [0.09,0.24,0.33,0.05] : [0.10,0.36,0.13,0.13];
    return clamp(0.06 + pairQuirk + formula[0]*stated + formula[1]*typeFit + formula[2]*latentFit +
      formula[3]*c.appeal + 0.1*v.response);
  }
  function outcome(viewer, candidate, day) {
    const forward = attraction(viewer, candidate, day), reverse = attraction(candidate, viewer, day);
    // Graded synthetic preference depends on hidden affinity, time, a threshold and the mechanism above.
    const label = x => x > 0.60 ? 2 : x > 0.43 ? 1 : 0;
    return { forward: label(forward), reverse: label(reverse), mutual: Math.min(label(forward), label(reverse)) };
  }
  const events = [];
  for (let day = 0; day < 70; day++) {
    const profiles = profilesAt(day);
    const strata = groups.map((_, group) => profiles.filter(p => p.group === group));
    const views = new Map(profiles.map(p => [p.id, snapshot(p)]));
    for (const viewer of profiles) {
      if (viewer.scenario === 'cold' || (viewer.scenario === 'sparse' && day % 9 !== 0)) continue;
      for (let position = 0; position < 2; position++) {
        const pool = rng() < 0.72 ? strata[mechanism === 'temporal' ? 1 : viewer.id % 5] : profiles;
        let candidate;
        for (let attempt = 0; attempt < 10 && !candidate; attempt++) {
          const p = pool[Math.floor(rng() * pool.length)];
          if (p && canRank(viewer,p,day)) candidate = p;
        }
        if (!candidate) continue;
        const row = { viewer: viewer.id, target: candidate.id, day, position, features: views.get(candidate.id) };
        events.push({ ...row, type: 'impression' });
        const p = attraction(viewer, candidate, day);
        const feedback = rng() < p ? (rng() < p * 0.65 ? 'request' : rng() < 0.6 ? 'like' : 'save')
          : rng() < 0.2 ? 'not_my_type' : rng() < 0.45 ? 'dismiss' : 'open';
        events.push({ ...row, type: feedback });
        if (feedback === 'request') {
          const response = rng() < attraction(candidate, viewer, day) ? 'accepted' : 'declined';
          events.push({ ...row, type: response });
        }
      }
    }
  }
  return { seed, mechanism, size, events, profilesAt, outcome,
    datasetId: hash({ version: 1, seed, mechanism, size, events: events.length }).slice(0,16) };
}

