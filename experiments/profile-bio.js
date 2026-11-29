import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { embedHybrid, loadHybridModel, models, modelVersion } from './hybrid-models.js';
import { buildBioTaste, rankForYouWithBio } from '../src/recommendations/profile-bio-learning.js';

// Each triple contains past profile text, a new intended fit, and a distractor.
const cases = [
  ['low-key weekends',
    ['My Sunday starts with coffee and a browse through secondhand books.', 'I enjoy cooking at home then going for a slow evening walk.'],
    'Give me a cosy tea shop and an unhurried afternoon conversation.',
    'I spend Saturdays at packed DJ sets and plan big bar crawls.'],
  ['lively plans',
    ['I bring friends together to dance at live gigs on Friday.', 'Hosting crowded board-game parties is my favourite thing.'],
    'You will find me singing with a big group at karaoke after dinner.',
    'A night alone with tea, a crossword and an early bedtime is ideal.'],
  ['practical volunteering',
    ['I pack groceries for a community pantry on weekends.', 'I volunteer to serve meals at the neighbourhood kitchen.'],
    'My spare Sundays go to delivering food parcels with a local charity.',
    'Most Sundays I browse expensive restaurant menus and try new cocktail bars.'],
  ['creative evenings',
    ['I carve stamps and print my own greeting cards at home.', 'I take evening classes where we turn lumps of clay into mugs.'],
    'I unwind at a workshop making jewellery from scrap metal.',
    'I unwind by following football transfers and arguing about team lineups.'],
  ['outdoors without exact tags',
    ['I get up early to follow the forest trail and watch birds.', 'On free afternoons I cycle along the reservoir away from traffic.'],
    'I borrow a kayak and paddle along quiet stretches of the coast.',
    'I spend long afternoons collecting new outfits in air-conditioned malls.'],
  ['negation contrast',
    ['I go rock climbing at the gym several times a week.', 'I like planning bouldering sessions and trying new routes.'],
    'I spend weekends working on my grip and tackling problems on the climbing wall.',
    'I hate climbing walls, bouldering and rock climbing. I avoid the climbing gym.'],
  ['generic bio control',
    ['I enjoy discussing films in a small independent cinema club.', 'I watch old movies and write notes about the directors.'],
    'I browse film archives and host quiet movie nights with friends.',
    'I love everything, go with the flow and can have fun anywhere.'],
  ['opposite stated preferences',
    ['I cook and garden at home most weekends.', 'I prefer pottery, reading and slow walks close to home.'],
    'My Sundays are for tending plants and trying a new soup recipe.',
    'I spend weekends at festivals. I am looking for someone who gardens, cooks soup and reads quietly.'],
];
const now = Date.UTC(2026, 10, 7);
const day = 86_400_000;
const engine = await loadHybridModel('bge');
let result;
try {
  const inferenceStart = performance.now();
  const texts = cases.flatMap(([, history, relevant, control]) => [...history, relevant, control]);
  const embedded = await embedHybrid(engine, 'bge', texts.map(text => ({ text, role: 'self' })));
  const inferenceMs = performance.now() - inferenceStart;
  const viewerTraits = { sociability: 0.1 };
  const candidate = { traits: { sociability: 50 } };
  const event = (targetId, days) => ({ targetId, at: now - days * day, type: 'profile_saved', sourceHash: targetId });
  const rows = cases.map(([name, history, relevant, control], i) => {
    const [first, second, relevantVector, controlVector] = embedded.slice(i * 4, i * 4 + 4);
    const sources = new Map([['first', { hash: 'first', vector: first }], ['second', { hash: 'second', vector: second }]]);
    const taste = buildBioTaste([event('first', 3), event('second', 1)], sources, now);
    const target = rankForYouWithBio(0.65, viewerTraits, candidate, taste, relevantVector);
    const other = rankForYouWithBio(0.65, viewerTraits, candidate, taste, controlVector);
    return { name, history, relevant, control, traitBaseline: 0.62, relevantScore: target.score, controlScore: other.score,
      bioWeight: target.bioWeight, outcome: target.score > other.score ? 'win' : target.score < other.score ? 'loss' : 'tie' };
  });

  const sources = new Map([
    ['quiet-1', { hash: 'quiet-1', vector: embedded[0] }], ['quiet-2', { hash: 'quiet-2', vector: embedded[1] }],
    ['active-1', { hash: 'active-1', vector: embedded[16] }], ['active-2', { hash: 'active-2', vector: embedded[17] }],
  ]);
  const oldHistory = [event('quiet-1', 35), event('quiet-2', 30)];
  const adaptation = [[], [event('active-1', 1)], [event('active-1', 1), event('active-2', 0)]].map((incoming, i) => {
    const taste = buildBioTaste([...oldHistory, ...incoming], sources, now);
    const quiet = rankForYouWithBio(0.65, viewerTraits, candidate, taste, embedded[2]);
    const active = rankForYouWithBio(0.65, viewerTraits, candidate, taste, embedded[18]);
    return { recentOutdoorsSaves: i, quietScore: quiet.score, outdoorsScore: active.score, effectiveBioShare: quiet.bioWeight };
  });
  result = { model: models.bge.id, version: modelVersion('bge'), fixedNow: new Date(now), bios: texts.length,
    loadMs: engine.loadMs, inferenceMs,
    baseline: { wins: 0, ties: rows.length, losses: 0 },
    hybrid: Object.fromEntries(Object.entries({ wins: 'win', ties: 'tie', losses: 'loss' })
      .map(([key, outcome]) => [key, rows.filter(row => row.outcome === outcome).length])),
    cases: rows, adaptation };
} finally {
  await engine.close();
}
await writeFile(new URL('./results/PROFILE_BIO_EXPERIMENT.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ ...result, cases: result.cases.map(({ name, outcome, relevantScore, controlScore }) =>
  ({ name, outcome, margin: relevantScore - controlScore })) }, null, 2));

