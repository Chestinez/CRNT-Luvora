const byId = id => document.getElementById(id);
const fmt = value => value == null ? 'missing' : value.toFixed(3);
const element = (tag, content) => {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  return node;
};
async function api(path, body) {
  const response = await fetch('/api/lab/hybrid/' + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
function attach(formId, targetId, callback) {
  const form = byId(formId);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const target = byId(targetId), button = form.querySelector('button');
    button.disabled = true;
    target.textContent = 'Running locally…';
    try {
      await callback(Object.fromEntries(new FormData(form)), target);
    } catch (error) {
      target.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}
const reviewKey = 'luvora-hybrid-v2:last-review';
function showReview(target, item) {
  if (!item.suggestion) {
    target.textContent = item.valid ? 'The model abstained. No supported feature was returned.' : 'The model returned an invalid decision.';
    return;
  }
  const { suggestion } = item;
  target.replaceChildren(element('pre', JSON.stringify(suggestion, null, 2)));
  if (item.expectedRole !== suggestion.role) target.append(element('p', 'The predicted subject differs from the selected section.'));
  if (item.decision) target.append(element('p', `Saved decision · ${item.decision.status}${item.decision.value ? ' · ' + item.decision.value : ''}`));
  const select = element('select');
  select.setAttribute('aria-label', 'Corrected value');
  select.append(...['yes', 'no', 'conditional'].map(value => new Option(value, value)));
  select.value = item.decision?.value ?? suggestion.value;
  const role = element('select');
  role.setAttribute('aria-label', 'Corrected subject role');
  role.append(...['self', 'desired'].map(value => new Option(value, value)));
  role.value = item.decision?.role ?? suggestion.role;
  target.append(select, role);
  for (const [status, text] of [['accepted', 'Accept suggestion'], ['corrected', 'Save edit'], ['rejected', 'Reject suggestion']]) {
    const button = element('button', text);
    button.addEventListener('click', () => {
      item.decision = { status, value: status === 'rejected' ? null : status === 'corrected' ? select.value : suggestion.value,
        role: status === 'rejected' ? null : status === 'corrected' ? role.value : suggestion.role };
      localStorage.setItem(reviewKey, JSON.stringify(item));
      showReview(target, item);
    });
    target.append(button);
  }
  target.append(element('p', 'Reviews are saved in this browser for the lab preview.'));
}
try {
  const previous = JSON.parse(localStorage.getItem(reviewKey));
  if (previous) showReview(byId('review'), previous);
} catch { /* A missing browser review is normal. */ }
attach('extract-form', 'review', async (fields, target) => showReview(target, await api('extract', fields)));
api('topics').then(topics => {
  const select = byId('extract-topic'), previous = select.value;
  select.replaceChildren(...topics.map(({ topic, category }) => new Option(`${topic} · ${category}`, topic)));
  select.value = previous;
}).catch(() => { /* The default topic is available when loading the list fails. */ });
attach('compare-form', 'embedding-results', async (fields, target) => {
  const rows = await api('compare', { desired: fields.desired, candidates: fields.candidates.split('\n').filter(text => text.trim()) });
  target.replaceChildren(...rows.map(row => {
    const card = element('article');
    card.className = 'lab-result';
    card.append(element('h3', row.model), element('p', `${row.ms.toFixed(1)} ms · within-model cosine`));
    row.ranked.forEach(item => card.append(element('p', `Candidate ${item.candidate} · ${fmt(item.cosine)}`)));
    return card;
  }));
});

async function loadDashboard() {
  const run = await api('results');
  const query = byId('hybrid-query'), seed = byId('hybrid-seed');
  const names = new Map(run.records.map(row => [row.query, `${row.topic} · ${row.split}`]));
  query.append(...[...names].map(([id, name]) => new Option(name, id)));
  query.value = run.records.find(row => row.split === 'test').query;
  seed.append(...run.seeds.map(value => new Option(value, value)));
  const render = () => {
    const rows = run.records.filter(row => row.seed === Number(seed.value) && row.query === query.value);
    byId('hybrid-prompt').textContent = rows.length ? `Viewer wants “${rows[0].viewer.desired.text}” and says “${rows[0].viewer.self.text}”` : '';
    const baseline = rows.find(row => row.method === 'A');
    byId('hybrid-matches').replaceChildren(...rows.filter(row => ['A','B','D','E1','E2','E3'].includes(row.method)).map(row => {
      const card = element('article');
      card.className = 'lab-result';
      card.append(element('h3', row.method));
      row.rows.forEach((item, index) => {
        const oldRank = baseline.rows.findIndex(candidate => candidate.id === item.id) + 1;
        const details = element('details');
        details.append(element('summary', `#${index + 1} ${item.id} · ${fmt(item.reciprocal)} · A #${oldRank}`),
          element('p', `Forward ${fmt(item.forward.score)} · Reverse ${fmt(item.reverse.score)} · Coverage ${fmt(item.coverage)}`),
          element('p', `Candidate says “${item.self.text}” and wants “${item.desired.text}”`),
          element('pre', JSON.stringify({ forward: item.forward.breakdown, reverse: item.reverse.breakdown }, null, 2)));
        card.append(details);
      });
      return card;
    }));
  };
  query.addEventListener('change', render);
  seed.addEventListener('change', render);
  render();
  byId('research-status').textContent = `${run.seeds.length} seeds · ${names.size} authored queries · ${run.repetition.filter(item => item.identical).length}/${run.repetition.length} matching repeat checks`;
  const dashboard = byId('hybrid-dashboard');
  const metrics = run.metrics;
  dashboard.append(element('p', `Held-out extraction precision ${fmt(metrics.extraction.test.precision)} · recall ${fmt(metrics.extraction.test.recall)}`));
  for (const [key, item] of Object.entries(metrics.semantics)) dashboard.append(element('p', `${key} · held-out forward nDCG ${fmt(item.test.forward)} · ${item.test.contradictionsAhead} contradiction inversions`));
  for (const [key, item] of Object.entries(metrics.matching)) dashboard.append(element('p', `${key} · mutual nDCG ${fmt(item.test.ndcg)} · coverage ${fmt(item.test.coverage)}`));
  for (const [key, item] of Object.entries(run.preprocessing)) dashboard.append(element('p', `${key} · ${item.entries} descriptions · processing ${((item.totalPrimaryMs ?? item.executionMs) / 1000).toFixed(2)} s`));
  const failures = element('details');
  failures.append(element('summary', 'Recorded anomalies'), element('pre', JSON.stringify(metrics.anomalies, null, 2)));
  dashboard.append(failures);
}
loadDashboard().catch(error => { byId('research-status').textContent = error.message; });
