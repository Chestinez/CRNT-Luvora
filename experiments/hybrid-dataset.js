import { readFileSync } from 'node:fs';
import { hash } from './models.js';

const source = readFileSync(new URL('./hybrid-cases.txt', import.meta.url), 'utf8');
export const fixtureHash = hash(source);
const categories = [
  'lifestyle','lifestyle','personality','humour','communication','lifestyle','values','values','goal','personality','values','interests',
  'interests','lifestyle','goal','communication','humour','values','interests','personality','communication','lifestyle','lifestyle','goal',
  'interests','interests','values','communication','lifestyle','humour','lifestyle','personality','goal','interests','values','communication',
];
const required = new Set([8, 14, 23]);
const unknown = new Set([8, 13, 14, 23, 32]);
const makeText = (id, topic, category, role, text, value, hard = false) => ({
  id, topic, category, role, text, reference: value == null ? null : { role, value, hard },
});
export const cards = source.split(/\r?\n/u).filter(line => line.trim() && !line.startsWith('#')).map((line, i) => {
  const [topic, desired, yes, no, partial, reject] = line.split('|');
  const category = categories[i], id = `v2-${i + 1}`;
  return { id, topic, category, split: ['dev', 'validation', 'test'][Math.floor(i / 12)],
    desired: makeText(`${id}:desired`, topic, category, 'desired', desired, 'yes', required.has(i)),
    yes: makeText(`${id}:yes`, topic, category, 'self', yes, 'yes'),
    no: makeText(`${id}:no`, topic, category, 'self', no, 'no'),
    partial: makeText(`${id}:partial`, topic, category, 'self', partial, unknown.has(i) ? null : 'conditional'),
    reject: makeText(`${id}:reject`, topic, category, 'desired', reject, 'no', /\b(?:only date|require|need someone)\b/iu.test(reject)),
  };
});
// Unrelated and role-switching cases do not participate in matching or confirmation.
const controls = [
  ['I have a blue backpack.', null],
  ['I do not want a partner who keeps a dog.', { role: 'desired', value: 'no', hard: false }],
  ['I do not mind sharing a house with a dog.', { role: 'self', value: 'conditional', hard: false }],
  ['A dog is an animal. The end.', null],
  ['My sister adopted a dog. I have no preference about dogs myself.', null],
  ['I want to adopt a dog myself.', { role: 'self', value: 'yes', hard: false }],
  ['My partner absolutely must want to share a home with a dog.', { role: 'desired', value: 'yes', hard: true }],
  ['I am not sure whether I would want to live with a dog.', null],
].map(([text, reference], i) => ({ id: `control-${i}`, topic: 'keeping a dog', category: 'lifestyle',
  role: i % 2 ? 'self' : 'desired', text, reference, control: true }));
export const sections = [...cards.flatMap(card => [card.desired, card.yes, card.no, card.partial, card.reject]), ...controls];

export function hybridPopulation(seed, card) {
  const index = cards.indexOf(card);
  const base = Math.floor(index / 12) * 12;
  const reverse = cards[base + ((index - base + 5) % 12)];
  let state = (seed + index * 113) >>> 0;
  const random = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
  const traits = () => Object.fromEntries(['sociability', 'communication', 'planning'].map(key => [key, Math.round(35 + 30 * random())]));
  const baseProfile = (id, self, desired) => ({
    id, self, desired, traits: traits(), desiredTraits: traits(), interests: ['music'],
    preferences: { goals: ['long-term'], sharedInterests: true, hardAge: true, ageMin: 21, ageMax: 55 },
    relationshipGoal: 'long-term', birthDate: '1996-01-01', seekingGenders: ['any'], genderIdentity: 'nonbinary',
    regionCode: 'SG', accountStatus: 'active', datingStatus: 'single', discoverable: true,
  });
  const viewer = baseProfile(`${card.id}:viewer`, reverse.yes, card.desired);
  const candidates = [
    { ...baseProfile('mutual', card.yes, reverse.desired), forwardLabel: 2, mutualLabel: 2 },
    { ...baseProfile('opposed', card.no, reverse.desired), forwardLabel: 0, mutualLabel: 0 },
    { ...baseProfile('one-sided', card.partial, reverse.reject), forwardLabel: card.partial.reference ? 1 : null, mutualLabel: 0 },
    { ...baseProfile('under-minimum-age', card.yes, reverse.desired), birthDate: '2007-01-01' },
  ];
  // Baseline traits are nuisance evidence. The graded contrast is authored around explicit
  // agreement/conflict in the two texts, with shared goals and the same hard rules.
  if (index % 3 === 0) candidates[2].traits = {};
  if (card.topic === 'long-term commitment') candidates[1].relationshipGoal = 'open-to-exploring';
  if (card.topic === 'living together') {
    candidates[2].self = { ...candidates[2].self, id: `${card.id}:withheld`, text: '' };
  }
  return { viewer, candidates };
}
