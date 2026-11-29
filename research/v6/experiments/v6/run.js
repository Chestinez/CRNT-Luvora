import { mkdir, writeFile } from 'node:fs/promises';
import { createWorld } from '../v5/simulation.js';
import { evaluate, mean, queryPools } from '../v5/benchmark.js';
import { learn, random, snapshot, tasteFit } from '../v5/domain.js';
import { blendPair, hasSustainedShift, learnedShare, policies } from './learning.js';
import { discoveryScore } from './contract.js';
import { couplePost, person } from './fixtures.js';

const methods = ['legacy80', 'v5-reciprocal', ...policies];
const heldOut = [];
const replayDay = 64;
const window = [7, 45];
for (const [size, seed] of [[144, 15001], [480, 15101], [1000, 15201]]) {
  for (const [index, mechanism] of ['stated', 'latent', 'temporal'].entries()) {
    const world = createWorld({ size, seed: seed + index, mechanism });
    const pools = queryPools(world, replayDay, window);
    const states = learn(world.events, replayDay, ...window);
    const people = new Map(world.profilesAt(replayDay).map(p => [p.id, p]));
    const viewerSide = (actor, target) => {
      const state = states.get(actor.id);
      const { fit, confidence } = tasteFit(state, target, true);
      return { fit, confidence, days: replayDay - actor.joined, shift: hasSustainedShift(state) };
    };
    const inputs = new Map(pools.map(p => [p.viewer, new Map(p.eligible.map(row => {
      const a = people.get(p.viewer), b = people.get(row.id);
      return [row.id, { forward: row.features.forward, reverse: row.features.reverse,
        viewer: viewerSide(a, b), candidate: viewerSide(b, a) }];
    }))]));
    const results = Object.fromEntries(methods.map(method => [method, evaluate(
      pools, method === 'legacy80' ? 'fixed80' : 'reciprocal', null, 0.3, size,
      policies.includes(method) ? (id, row) => blendPair(inputs.get(id).get(row.id), method) : undefined,
    )]));
    heldOut.push({ size, seed: world.seed, mechanism, results,
      driftSides: [...states.values()].filter(hasSustainedShift).length });
  }
}

function summary(results) {
  const known = values => values.filter(Number.isFinite);
  const average = values => known(values).length ? mean(known(values)) : null;
  return Object.fromEntries(methods.map(method => {
    const cohorts = results.map(item => item.results[method]);
    return [method, {
      mutual: average(cohorts.map(row => row.n10)),
      forward: average(cohorts.map(row => row.forward)), reverse: average(cohorts.map(row => row.reverse)),
      sustainedShift: average(cohorts.flatMap(row => row.ranks.filter(item => item.scenario === 'shift').map(item => item.n10))),
      curiosity: average(cohorts.flatMap(row => row.ranks.filter(item => item.scenario === 'curiosity').map(item => item.n10))),
      sparse: average(cohorts.flatMap(row => row.ranks.filter(item => item.scenario === 'sparse').map(item => item.n10))),
      catalogueCoverage: average(cohorts.map(row => row.coverage)),
      cohortWinsAgainstLegacy: cohorts.filter((row, i) => row.n10 > results[i].results.legacy80.n10).length,
    }];
  }));
}

function scriptedShift(name) {
  const lively = person('lively', 86), quiet = person('quiet', 14);
  const events = [];
  const add = (day, target, i) => {
    const row = { viewer: 'v', target: target.id + i, day, features: snapshot(target) };
    events.push({ ...row, type: 'impression' }, { ...row, type: 'request' });
  };
  for (const [i, day] of [3, 6, 10, 13, 17, 21, 25, 28].entries()) add(day, lively, i);
  const quietDays = { sustained: [32, 34, 36, 38, 40, 42, 44, 47, 49], curiosity: [32, 34], noExposure: [] };
  for (const [i, day] of quietDays[name].entries()) add(day, quiet, i);
  return [31, 35, 42, 50, 60, 100].map(day => {
    const state = learn(events, day, ...window).get('v');
    const active = hasSustainedShift(state);
    return {
      day, recentEvidence: state.windows[0].evidence, shift: active,
      quietTaste: tasteFit(state, quiet, true).fit, livelyTaste: tasteFit(state, lively, true).fit,
      methods: Object.fromEntries(policies.map(policy => {
        const grade = (target, forward) => {
          const { fit, confidence } = tasteFit(state, target, true);
          return blendPair({ forward, reverse: 0.78, viewer: { fit, confidence, days: day, shift: active },
            candidate: { fit: 0.5, confidence: 0, days: day, shift: false } }, policy);
        };
        return [policy, { share: learnedShare(policy, tasteFit(state, quiet, true).confidence, day, active),
          quiet: grade(quiet, 0.73), lively: grade(lively, 0.81) }];
      })),
    };
  });
}

function storyReplay() {
  const viewer = person('viewer');
  const quiet = person('q'), lively = person('l', 75, 25);
  const different1 = person('d1', 91, 10, { traits: { sociability: 91, communication: 15, planning: 15 } });
  const different2 = person('d2', 93, 10, { traits: { sociability: 93, communication: 20, planning: 20 } });
  const people = new Map([viewer, quiet, lively, different1, different2].map(p => [p.id, p]));
  const posts = [couplePost('pair-only', quiet, lively, ['travel']),
    couplePost('topic-only', different1, different2, ['cooking']),
    couplePost('combined', quiet, lively, ['cooking'])];
  const first = posts[2];
  posts.push({ ...first, id: 'unknown-pair', pair: { ...first.pair, featureApprovals: [] }, tags: ['woodwork'] });
  const contentTopics = new Map([['cooking', 1], ['travel', 0.2], ['woodwork', 0.55]]);
  return Object.fromEntries(['topic', 'pair', 'combined'].map(strategy => [strategy, posts.map(post => ({
    id: post.id, score: discoveryScore({ viewer, post, people, contentTopics, strategy }),
  })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))]));
}

function auxSignalReplay(regime, seed) {
  const rng = random(seed);
  const bins = 5;
  const groups = ['explicit', 'rawDwell', 'activeDwell', 'chat', 'dwellAndChat'];
  const ranks = Object.fromEntries(groups.map(key => [key, []]));
  let usefulChat = 0, matchedChat = 0;
  const ndcg = (ranked, ideal) => {
    const dcg = items => items.slice(0, 5).reduce((sum, p, i) => sum + (2 ** p.grade - 1) / Math.log2(i + 2), 0);
    return dcg(ideal) ? dcg(ranked) / dcg(ideal) : null;
  };
  for (let user = 0; user < 100; user++) {
    const wanted = Math.floor(rng() * bins);
    const curiosity = (wanted + 1 + Math.floor(rng() * (bins - 1))) % bins;
    const past = Array.from({ length: bins }, () => ({ views: 0, explicit: 0, rawDwell: 0, active: 0, matches: 0, chat: 0 }));
    for (let i = 0; i < 50; i++) {
      const g = Math.floor(rng() * bins), state = past[g];
      const liked = rng() < (g === wanted ? 0.42 : 0.26);
      const length = 4 + 5 * g;
      const foreground = (rng() * 18 + (regime === 'curiosity' ? 12 * Number(g === curiosity) : 12 * Number(g === wanted))) / 30;
      const idle = rng() < 0.12 ? 85 : 0;
      state.views++;
      state.explicit += Number(liked);
      state.rawDwell += (length + foreground * 30 + idle) / 75;
      state.active += Math.min(1, foreground);
      if (liked && rng() < (regime === 'sparse-chat' ? 0.08 : 0.45)) {
        matchedChat++;
        state.matches++;
        const reciprocal = rng() < (regime === 'curiosity' ? (g === curiosity ? 0.77 : 0.46) : (g === wanted ? 0.77 : 0.46));
        usefulChat += Number(reciprocal);
        state.chat += Number(reciprocal);
      }
    }
    const options = Array.from({ length: 25 }, (_, id) => {
      const g = id % bins, targetFit = rng(), state = past[g];
      const grade = g === wanted ? (targetFit > 0.55 ? 2 : 1) : Number(targetFit > 0.84);
      const explicit = state.explicit / (state.views + 3);
      const base = 0.35 * targetFit + 0.65 * explicit;
      const raw = 0.12 * state.rawDwell / Math.max(1, state.views);
      const dwell = state.views < 4 ? 0 : 0.12 * (state.active / state.views - 0.4);
      const chat = state.matches < 2 ? 0 : 0.12 * (state.chat / state.matches - 0.5) * Math.min(1, state.matches / 4);
      return { id, grade, explicit: base, rawDwell: base + raw,
        activeDwell: base + dwell, chat: base + chat, dwellAndChat: base + dwell + chat };
    });
    const ideal = [...options].sort((a, b) => b.grade - a.grade);
    for (const key of groups) ranks[key].push(ndcg([...options].sort((a, b) => b[key] - a[key] || a.id - b.id), ideal));
  }
  return { mutualAt5: Object.fromEntries(groups.map(key => [key, mean(ranks[key].filter(Number.isFinite))])),
    historicalMatchedConversations: matchedChat, reciprocalProxyEvents: usefulChat };
}

const aux = Object.fromEntries(['informative', 'curiosity', 'sparse-chat'].map(regime => {
  const runs = [611, 1627, 4019].map(seed => auxSignalReplay(regime, seed));
  return [regime, { runs, average: Object.fromEntries(Object.keys(runs[0].mutualAt5)
    .map(key => [key, mean(runs.map(r => r.mutualAt5[key]))])) }];
}));
const compact = {
  setup: { node: process.version, windows: window, replayDay, queries: 900, maxCandidatesPerQuery: 40 },
  summary: summary(heldOut), heldOut: heldOut.map(({ results, ...cohort }) => ({ ...cohort,
    results: Object.fromEntries(Object.entries(results).map(([method, row]) => [method, {
      n10: row.n10, labelled: row.labelled, coverage: row.coverage, scenarios: row.scenarios,
    }])) })),
  shifts: Object.fromEntries(['sustained', 'curiosity', 'noExposure'].map(name => [name, scriptedShift(name)])),
  stories: storyReplay(), auxiliary: aux,
};
const output = new URL('../../results/', import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL('v6-results.json', output), JSON.stringify(compact, null, 2) + '\n');
console.log(JSON.stringify({ setup: compact.setup, summary: compact.summary,
  driftCount: heldOut.reduce((total, item) => total + item.driftSides, 0),
  stories: compact.stories, auxiliary: Object.fromEntries(Object.entries(aux).map(([key, row]) => [key, row.average])) }, null, 2));

