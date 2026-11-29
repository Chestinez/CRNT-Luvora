import { mkdir, writeFile } from 'node:fs/promises';
import { algorithms, cosine, day, learn, rank } from '../src/discovery/domain.js';
import { fixturePosts } from '../src/discovery/fixtures.js';
import { embedPosts } from '../scripts/discovery-embed.js';
import { embeddingSpec } from '../src/discovery/index.js';

const now = Date.UTC(2026, 10, 6, 12);
const posts = fixturePosts(now);
let model = { status: 'unavailable' };
try {
  const { vectors, ...timing } = await embedPosts(posts);
  model = { status: 'available', ...embeddingSpec, ...timing };
  posts.forEach((post, index) => Object.assign(post, { vector: vectors[index], modelKey: model.model + ':' + model.version }));
} catch (error) {
  model.error = error.message;
}
const scenarios = {
  stable: { history: [['gaming','SAVE',4],['gaming','LIKE',1]], labels: { gaming: 3, quality_time: 1 } },
  shifted: { history: [['gaming','SAVE',35],['gaming','SAVE',30],['outdoors','LIKE',1],['outdoors','SAVE',0]], labels: { outdoors: 3, gaming: 1 } },
  mixed: { history: [['cooking','SAVE',3],['communication','SAVE',2]], labels: { cooking: 3, communication: 3 } },
  negative: { history: [['gaming','NOT_INTERESTED',2],['gaming','NOT_INTERESTED',1],['communication','SAVE',0]], labels: { communication: 3, mutual_support: 1 } },
  cold: { history: [], labels: null },
  contradictory: { history: [['gaming','SAVE',2],['gaming','NOT_INTERESTED',1],['outdoors','LIKE',1]], labels: { gaming: 1, outdoors: 3 } },
  repeat: { history: [['cooking','SAVE',1]], labels: { cooking: 3, communication: 1 }, exposure: 'cooking' },
  reset: { history: [['gaming','SAVE',2]], labels: null, reset: true },
  longTail: { history: [['mutual_support','LIKE',1],['mutual_support','SAVE',0]], labels: { mutual_support: 3, communication: 1 } },
};
function eventsFor(history, split) {
  const used = new Map();
  return history.map(([topic, type, age], i) => {
    const matches = posts.filter(post => post.split === split && post.topics.includes(topic));
    const index = used.get(topic) ?? 0;
    used.set(topic, index + 1);
    return { seq: i + 1, postId: matches[index % matches.length].id, type, at: new Date(now - age * day) };
  });
}
const dcg = grades => grades.reduce((sum, grade, i) => sum + (2 ** grade - 1) / Math.log2(i + 2), 0);
const average = items => items.length ? items.reduce((sum, item) => sum + item, 0) / items.length : null;
const percentile = (items, q) => [...items].sort((a, b) => a - b)[Math.ceil(items.length * q) - 1];
const output = {};
for (const split of ['validation','held-out']) {
  const candidates = posts.filter(post => post.split === split);
  const lookup = new Map(candidates.map(post => [post.id, post]));
  output[split] = {};
  for (const [name, scenario] of Object.entries(scenarios)) {
    const history = eventsFor(scenario.history, 'development');
    if (scenario.exposure) for (const post of candidates.filter(item => item.topics.includes(scenario.exposure))) {
      history.push({ seq: history.length + 1, postId: post.id, type: 'IMPRESSION', at: new Date(now) });
    }
    const state = learn(history, posts, { now, resetThrough: scenario.reset ? history.length : 0 });
    const grade = item => Math.max(0, ...item.topics.map(topic => scenario.labels?.[topic] ?? 0));
    output[split][name] = {};
    for (const algorithm of algorithms) {
      const samples = [];
      let ranked;
      for (let i = 0; i < 12; i++) {
        const start = performance.now();
        ranked = rank(candidates, state, { algorithm, now });
        samples.push(performance.now() - start);
      }
      const top = ranked.slice(0, 10), top5 = top.slice(0, 5);
      const ideal = candidates.map(grade).sort((a, b) => b - a);
      const wins = ranked.flatMap((item, i) => ranked.slice(i + 1).filter(other => grade(item) !== grade(other))
        .map(other => Number(grade(item) > grade(other))));
      const relevant = top5.filter(item => grade(item) > 0).length;
      const tags = new Set(top5.flatMap(item => item.topics));
      output[split][name][algorithm] = {
        ndcg5: scenario.labels ? dcg(top5.map(grade)) / dcg(ideal.slice(0, 5)) : null,
        ndcg10: scenario.labels ? dcg(top.map(grade)) / dcg(ideal.slice(0, 10)) : null,
        precision5: scenario.labels ? relevant / 5 : null,
        recall5: scenario.labels ? relevant / ideal.filter(Boolean).length : null,
        pairwise: scenario.labels ? average(wins) : null,
        topicCoverage5: tags.size,
        novelTopicRate5: top5.filter(item => item.topics.every(topic => !state.topics.has(topic))).length / 5,
        repeatRate5: top5.filter(item => state.seen.has(item.id)).length / 5,
        intraListCosine5: model.status === 'available' ? average(top5.flatMap((item, i) => top5.slice(i + 1)
          .map(other => cosine(lookup.get(item.id).vector, lookup.get(other.id).vector)))) : null,
        rankMsP50: percentile(samples, 0.5), rankMsP95: percentile(samples, 0.95),
        top5: top5.map(item => ({ id: item.id, title: lookup.get(item.id).title, topics: item.topics })),
      };
    }
  }
}
const adapt = [];
const history = eventsFor([['gaming','SAVE',31],['gaming','LIKE',29]], 'development');
const outdoors = posts.filter(post => post.topics.includes('outdoors') && post.split !== 'held-out');
for (let step = 0; step <= outdoors.length; step++) {
  if (step) history.push({ seq: history.length + 1, postId: outdoors[step - 1].id, type: 'LIKE', at: new Date(now - (4 - step) * day) });
  const state = learn(history, posts, { now });
  const head = rank(posts.filter(post => post.split === 'held-out'), state, { algorithm: 'P1', now }).slice(0, 5);
  adapt.push({ step, gaming: state.topics.get('gaming'), outdoors: state.topics.get('outdoors'),
    outdoorsTop5: head.filter(item => item.topics.includes('outdoors')).length });
}
const held = Object.values(output['held-out']);
const summary = Object.fromEntries(algorithms.map(key => [key, Object.fromEntries(
  ['ndcg5','ndcg10','precision5','recall5','pairwise','topicCoverage5','novelTopicRate5','repeatRate5','intraListCosine5','rankMsP50','rankMsP95']
    .map(metric => [metric, average(held.map(item => item[key][metric]).filter(value => value !== null))]),
)]));
const results = { model, corpusSize: posts.length, fixedNow: new Date(now), splitSize: 16,
  summary, adaptation: adapt, splits: output, rssMiB: process.memoryUsage().rss / 1024 ** 2 };
const directory = new URL('./results/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL('DISCOVERY_V1_RANKING.json', directory), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify({ model, summary, adaptation: adapt, rssMiB: results.rssMiB }, null, 2));
