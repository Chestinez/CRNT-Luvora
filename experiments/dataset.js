import { readFileSync } from 'node:fs';
import { hash } from './models.js';

const source = readFileSync(new URL('./cases.txt', import.meta.url), 'utf8');
export const datasetHash = hash(source);
export const groups = [];
for (const line of source.split(/\r?\n/u).filter(line => line.trim() && !line.startsWith('#'))) {
  const fields = line.split('|').map(part => part.trim());
  if (!/^[012?]$/u.test(fields[0])) {
    const [id, split, scenario, category, desired, viewerSelf, candidateDesired] = fields;
    groups.push({ id, split, scenario, category, desired, viewerSelf, candidateDesired, cases: [] });
  } else {
    const group = groups.at(-1);
    const [grade, contradiction, self, rationale, reverse] = fields;
    group.cases.push({ id: `${group.id}-${group.cases.length + 1}`, groupId: group.id, split: group.split,
      scenario: group.scenario, category: group.category, desired: group.desired, viewerSelf: group.viewerSelf,
      candidateDesired: reverse ?? group.candidateDesired, self, rationale, grade: grade === '?' ? null : Number(grade),
      contradiction: contradiction === '?' ? null : contradiction === 'Y' });
  }
}
export const cases = groups.flatMap(group => group.cases);

export function population(seed, group, size = 120) {
  let state = seed >>> 0;
  const random = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
  const traits = () => Object.fromEntries(['sociability', 'communication', 'planning'].map(key => [key, Math.floor(random() * 101)]));
  const profile = id => ({
    id, traits: traits(), desiredTraits: traits(), interests: ['music'],
    preferences: { goals: ['long-term'], sharedInterests: true },
    relationshipGoal: 'long-term', birthDate: '1995-05-20', seekingGenders: ['any'], genderIdentity: 'nonbinary',
    regionCode: 'SG', accountStatus: 'active', datingStatus: 'single', discoverable: true,
  });
  const viewer = profile(`${group.id}-viewer`);
  const judged = group.cases.map(fixture => ({
    ...profile(fixture.id),
    ...(group.scenario === 'intentions' && fixture.grade === 0 ? { relationshipGoal: 'casual' } : {}),
    ...(group.scenario === 'missing' ? { traits: {} } : {}),
    fixture,
  }));
  // Give otherwise identical forward cases identical structured evidence, to isolate the text-only asymmetry.
  if (['asymmetry', 'complementary'].includes(group.scenario)) {
    judged[1].traits = judged[0].traits;
    judged[1].desiredTraits = judged[0].desiredTraits;
  }
  const distractors = Array.from({ length: Math.max(0, size - 1 - judged.length) }, (_, i) => {
    const candidate = profile(`unjudged-${i}`);
    if (i % 19 === 0) candidate.discoverable = false;
    if (i % 23 === 0) candidate.blockedIds = [viewer.id];
    return candidate;
  });
  return { viewer, candidates: [...judged, ...distractors] };
}
