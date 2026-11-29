import { mountWeightGraph } from './weight-graph.js';

const byId = id => document.getElementById(id);
const updateWeightGraph = mountWeightGraph();
const format = value => value == null ? 'unavailable' : Number(value).toFixed(3);
const names = { A: 'Structured', B: 'Bi-Encoder', C1: 'Cross-Encoder', C2: 'Cross-Encoder + NLI' };
let primary, secondary;

async function get(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error('Run unavailable. Generate results with npm run experiment:quick.');
  return response.json();
}
function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}
function options(id, values) {
  byId(id).replaceChildren(...values.map(([value, label]) => new Option(label, value)));
}
function render() {
  if (!primary) return;
  const seed = Number(byId('seed').value), group = byId('group').value;
  updateWeightGraph(seed, group);
  const matches = run => run?.results.filter(row => row.repetition === 0 && row.seed === seed && row.groupId === group) ?? [];
  const rows = matches(primary);
  const baseline = new Map(rows.find(row => row.algorithm === 'A')?.judged.map(item => [item.candidateId, item.rank]));
  const other = matches(secondary);
  byId('prompt').textContent = rows[0]?.judged[0]?.fixture.desired ?? '';
  byId('rankings').replaceChildren(...rows.map(row => {
    const card = element('article');
    card.className = 'lab-result';
    card.append(element('h3', `${row.algorithm} · ${names[row.algorithm]}`));
    const config = primary.configs[row.algorithm];
    card.append(element('p', `${row.eligibleCount} eligible. Semantic ${config.semanticWeight * 100}%, cross ${config.crossWeight * 100}%.`));
    for (const item of row.judged) {
      const details = element('details');
      const delta = (baseline.get(item.candidateId) ?? item.rank) - item.rank;
      const compared = other.find(value => value.algorithm === row.algorithm)?.judged.find(value => value.candidateId === item.candidateId);
      details.append(element('summary', `#${item.rank} · ${item.candidateId} · ${format(item.reciprocal)} · Δ ${delta}${compared ? ` · other run #${compared.rank}` : ''}`));
      const meter = element('meter');
      meter.max = 1;
      meter.value = item.reciprocal ?? 0;
      meter.setAttribute('aria-label', 'Reciprocal alignment');
      details.append(meter, element('p', item.fixture.self || 'Candidate description missing'),
        element('p', `Reverse direction · ${item.fixture.candidateDesired} → ${item.fixture.viewerSelf}`),
        element('p', `Judgment ${item.fixture.grade ?? 'ambiguous'} · ${item.fixture.rationale}`),
        element('pre', JSON.stringify({ viewerTraits: row.viewerTraits, viewerDesiredTraits: row.viewerDesiredTraits,
          candidateTraits: item.candidateTraits, forward: item.forward, reverse: item.reverse, coverage: item.coverage }, null, 2)));
      card.append(details);
    }
    return card;
  }));
  const sweep = primary.weightSweep?.find(row => row.groupId === group && row.semanticWeight === Number(byId('weight').value));
  byId('sweep').textContent = sweep && seed === primary.seeds[0]
    ? 'Judged candidates · ' + sweep.judged.map(item => `#${item.rank ?? '—'} ${item.candidateId} (${format(item.reciprocal)})`).join(' → ')
      + (sweep.top10 ? '\nTop 10 · ' + sweep.top10.join(' · ') : '')
    : 'The weight sweep covers held-out challenges on the first seed.';
  const describe = run => {
    const timing = run.inference.map(row => `${row.key} · ${row.inferred} unique inputs · ${format(row.inferenceMs)} ms · ${row.cacheHits} cache hits`);
    const quality = (run.metrics ?? []).map(row => `${row.algorithm} · judged nDCG ${format(row.judgedNdcg)} · paraphrase ${row.paraphrase.wins}/${row.paraphrase.total} · negation ${row.negation.wins}/${row.negation.total} · reciprocity ${row.reciprocity.wins}/${row.reciprocity.total}`);
    return [`${run.id} · ${run.preset} · ${run.repeats} rounds`,
      ...quality, ...timing, ...Object.entries(run.unavailable).map(([model, reason]) => `${model} unavailable · ${reason}`), run.error].filter(Boolean).join('\n');
  };
  byId('measurements').textContent = [primary, secondary].filter(Boolean).map(describe).join('\n\n');
}
async function loadPrimary() {
  primary = await get(`/api/lab/runs/${byId('run').value}`);
  options('seed', primary.seeds.map(seed => [seed, seed]));
  options('group', [...new Map(primary.results.map(row => [row.groupId, `${row.groupId} · ${row.split} · ${row.scenario}`]))]);
  byId('group').value = primary.results.find(row => row.split === 'test')?.groupId ?? byId('group').value;
  options('weight', [...new Set(primary.weightSweep?.map(row => row.semanticWeight))].map(weight => [weight, `${weight * 100}%`]));
  byId('weight').value = '0.2';
  byId('status').textContent = 'Ranks are positions in the shared eligible pool. Only reviewed candidates are displayed here.';
  render();
}
const guard = callback => async () => {
  try { await callback(); } catch (error) { byId('status').textContent = error.message; }
};
byId('run').addEventListener('change', guard(loadPrimary));
byId('compare').addEventListener('change', guard(async () => {
  secondary = byId('compare').value ? await get(`/api/lab/runs/${byId('compare').value}`) : null;
  render();
}));
for (const id of ['seed', 'group', 'weight']) byId(id).addEventListener('change', render);
await guard(async () => {
  const runs = await get('/api/lab/runs');
  for (const id of runs) {
    byId('run').add(new Option(id, id));
    byId('compare').add(new Option(id, id));
  }
  await loadPrimary();
})();
