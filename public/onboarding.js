const byId = id => document.getElementById(id);
const element = (tag, text) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
};
const sections = {
  about: ['About yourself', "Tell us a little about yourself. What do you enjoy, and what are you like around people you're comfortable with?"],
  partner: ['Your ideal partner', 'What kind of person would you enjoy getting to know? Feel free to describe their personality, interests and values.'],
  expectations: ['Your relationship expectations', 'What matters most to you in a relationship? Think about communication, quality time and future goals.'],
};
const state = { owner: null, sections: new Map(), jobs: new Set() };
const scope = id => 'onboarding-v3:' + id;
const notice = message => { byId('notice').textContent = message; };
const fields = form => Object.fromEntries(new FormData(form));
const labelFor = key => state.topics?.find(item => item.key === key)?.label ?? key;
const fmt = value => value == null ? 'unavailable' : value.toFixed(3);

async function api(path, method = 'GET', data) {
  const response = await fetch('/api/onboarding' + path, { method,
    ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }) });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}
function action(text, work) {
  const button = element('button', text);
  button.type = 'button';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await work(); } catch (error) { notice(error.message); } finally { button.disabled = false; }
  });
  return button;
}
function attach(id, work) {
  const form = byId(id);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try { await work(form); } catch (error) { notice(error.message); } finally { button.disabled = false; }
  });
}

async function saveSection(id, content) {
  const entry = state.sections.get(id);
  const response = await api('/descriptions/' + id, 'PUT', { text: content, revision: entry.revision });
  entry.revision = response?.revision ?? null;
  entry.status.textContent = content.trim() ? 'Saved privately.' : 'Description cleared.';
  await refresh();
  return response;
}
function watchJob(job, id) {
  if (state.jobs.has(job)) return;
  state.jobs.add(job);
  const owner = state.owner;
  async function tick() {
    if (owner !== state.owner) return;
    const entry = state.sections.get(id);
    try {
      const result = await api('/jobs/' + job);
      if (owner !== state.owner || entry.job !== job) return;
      if (['queued', 'running'].includes(result.status)) {
        entry.status.textContent = result.status === 'queued' ? 'Analysis queued.' : 'Analyzing locally. You can continue.';
        setTimeout(tick, 600);
        return;
      }
      entry.status.textContent = result.message ?? 'Analysis superseded by a newer edit.';
      await refresh();
    } catch (error) {
      if (owner === state.owner && entry.job === job) entry.status.textContent = 'Could not check analysis. Reload or retry.';
    } finally {
      if (entry.job !== job) state.jobs.delete(job);
    }
  }
  tick();
}
function showSections(data) {
  state.sections.clear();
  byId('sections').replaceChildren();
  for (const [id, [name, prompt]] of Object.entries(sections)) {
    const row = data.descriptions.find(item => item.text_category === scope(id));
    const panel = element('article');
    panel.className = 'lab-result';
    const label = element('label', name), text = element('textarea');
    text.rows = 3;
    text.maxLength = 1200;
    text.value = row?.content ?? '';
    text.setAttribute('aria-description', prompt);
    label.append(text);
    const status = element('p', row ? 'Saved privately.' : 'Optional.');
    status.setAttribute('role', 'status');
    const controls = element('div');
    controls.className = 'buttons';
    const entry = { revision: row?.onboarding_revision ?? null, status, text, job: null };
    state.sections.set(id, entry);
    controls.append(action('Save ' + name, async () => {
      entry.job = null;
      await saveSection(id, text.value);
    }), action('Analyze ' + name, async () => {
      if (!text.value.trim()) throw new Error('Enter a description before analyzing.');
      const saved = await saveSection(id, text.value);
      const job = await api('/descriptions/' + id + '/analysis', 'POST', { revision: saved.revision, method: byId('analysis-method').value });
      entry.job = job.id;
      entry.status.textContent = 'Analysis queued.';
      watchJob(job.id, id);
    }), action('Clear ' + name, async () => {
      entry.job = null;
      await saveSection(id, '');
      text.value = '';
    }));
    panel.append(element('p', prompt), label, controls, status);
    byId('sections').append(panel);
  }
}
function selectField(title, name, values, value) {
  const label = element('label', title), select = element('select');
  select.name = name;
  for (const item of values) select.append(new Option(item, item));
  select.value = value;
  label.append(select);
  return label;
}
function renderReview(items) {
  byId('suggestions').replaceChildren(...items.map(item => {
    const panel = element('article');
    panel.className = 'lab-result';
    panel.append(element('h3', labelFor(item.feature_key)), element('p', `${item.subject_role} · ${item.proposed_value} · ${item.preference_strength}`),
      element('blockquote', item.evidence_text), element('p', `Model or provider · ${item.extraction_model}`));
    if (item.condition_text) panel.append(element('p', `Condition · ${item.condition_text}`));
    if (item.review_status !== 'pending') {
      panel.append(element('p', `Reviewed · ${item.review_reason ?? item.review_status}`));
      return panel;
    }
    const send = async body => {
      await api('/suggestions/' + item.id, 'PATCH', body);
      await refresh();
      notice('Review saved.');
    };
    const form = element('form');
    form.hidden = true;
    const condition = element('label', 'Corrected condition');
    const conditionInput = element('input');
    conditionInput.name = 'condition';
    conditionInput.maxLength = 1200;
    conditionInput.value = item.condition_text ?? '';
    condition.append(conditionInput);
    form.append(selectField('Corrected role', 'role', ['self','desired'], item.subject_role),
      selectField('Corrected value', 'value', ['yes','no','conditional'], item.proposed_value),
      selectField('Corrected strength', 'strength', ['ordinary','strong','required'], item.preference_strength), condition,
      action('Save correction', () => send({ action: 'corrected', ...fields(form) })));
    form.addEventListener('submit', event => event.preventDefault());
    const buttons = element('div');
    buttons.className = 'buttons';
    buttons.append(action('Accept', () => send({ action: 'accepted' })), action('Edit', () => {
      form.hidden = false;
      form.querySelector('select').focus();
    }), action('Reject', () => send({ action: 'rejected' })), action('Mark misunderstood', () => send({ action: 'misunderstood' })));
    panel.append(buttons, form);
    return panel;
  }));
  if (!items.length) byId('suggestions').textContent = 'No suggestions yet. Direct entry is available below.';
}
function renderConfirmed(items) {
  const list = byId('confirmed');
  list.replaceChildren();
  for (const item of items) {
    const panel = element('article');
    panel.className = 'lab-result';
    panel.append(element('h3', labelFor(item.feature_key)),
      element('p', `${item.role} · ${item.value} · ${item.strength} · ${item.source_kind}`));
    if (item.condition_text) panel.append(element('p', `Condition · ${item.condition_text}`));
    if (item.needs_review) panel.append(element('p', 'Source changed. This confirmed preference stays active until you change or remove it.'));
    panel.append(action('Change ' + labelFor(item.feature_key), () => {
      const form = byId('manual-form');
      for (const [name, value] of Object.entries({ featureKey: item.feature_key, role: item.role, value: item.value,
        strength: item.strength, condition: item.condition_text ?? '' })) form.elements[name].value = value;
      form.elements.value.focus();
    }), action('Remove ' + labelFor(item.feature_key), async () => {
      await api(`/preferences/${item.role}/${item.feature_key}`, 'DELETE');
      await refresh();
    }));
    list.append(panel);
  }
  if (!items.length) list.textContent = 'No confirmed preferences yet.';
}
async function refresh(initialize = false) {
  const data = await api('/state');
  state.topics = data.topics;
  if (initialize) {
    state.owner = data.owner;
    state.jobs.clear();
    showSections(data);
    const form = byId('manual-form');
    form.elements.featureKey.replaceChildren(...data.topics.map(item => new Option(item.label, item.key)));
    const bounds = byId('bounds-form');
    bounds.elements.min.value = data.bounds?.preferred_age_min ?? 18;
    bounds.elements.max.value = data.bounds?.preferred_age_max ?? 80;
    bounds.elements.hard.checked = Boolean(data.bounds?.hard_age);
    byId('matches').replaceChildren();
    byId('profile').hidden = false;
  }
  renderReview(data.suggestions);
  renderConfirmed(data.confirmed);
  for (const job of data.jobs) {
    const section = job.text_category.split(':').at(-1), entry = state.sections.get(section);
    if (!entry) continue;
    if (['queued','running'].includes(job.status)) {
      entry.job = job.id;
      watchJob(job.id, section);
    } else if (entry.job === job.id || initialize) entry.status.textContent = job.message ?? job.status;
  }
}

attach('session-form', async form => {
  await api('/session', 'POST', fields(form));
  await refresh(true);
  notice('Synthetic profile opened.');
});
attach('manual-form', async form => {
  await api('/preferences', 'PUT', fields(form));
  await refresh();
  notice('Preference saved.');
});
attach('bounds-form', async form => {
  await api('/bounds', 'PATCH', { min: Number(form.elements.min.value), max: Number(form.elements.max.value), hard: form.elements.hard.checked });
  notice('Age preference saved.');
});
byId('preview-button').addEventListener('click', async () => {
  const target = byId('matches');
  target.textContent = 'Calculating…';
  try {
    const data = await api('/preview?model=' + byId('preview-model').value);
    target.replaceChildren(...data.ranked.map(item => {
      const panel = element('article');
      panel.className = 'lab-result';
      panel.dataset.testid = 'match-' + item.name;
      panel.append(element('h3', item.name), element('p', `Reciprocal ${fmt(item.reciprocal)} · coverage ${fmt(item.coverage)}`),
        element('p', `Forward ${fmt(item.forward.score)} · reverse ${fmt(item.reverse.score)}`));
      const details = element('details');
      details.append(element('summary', 'Category breakdown'), element('pre', JSON.stringify({
        forward: item.forward.details, reverse: item.reverse.details,
      }, null, 2)));
      panel.append(details);
      return panel;
    }));
    if (!data.ranked.length) target.textContent = 'No eligible profiles for the current settings.';
  } catch (error) { target.textContent = error.message; }
});

try {
  const people = await api('/personas');
  const picker = byId('session-form').elements.persona;
  picker.append(...people.map(person => new Option(person.name, person.id)));
  try {
    await refresh(true);
    picker.value = state.owner;
  } catch (error) { if (error.status !== 401) throw error; }
} catch (error) { notice(error.message); }
