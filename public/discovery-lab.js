const $ = id => document.getElementById(id);
let interests, cursor, observer, busy = false, pending = [];
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const label = tag => tag.replaceAll('_', ' ');
async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch('/api/discovery' + path, { method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'Discovery request failed.');
  return value;
}
const submit = (eventType, fields) => api('/interactions', {
  method: 'POST', body: { eventId: crypto.randomUUID(), eventType, ...fields },
});
async function run(work) {
  if (busy) return;
  busy = true;
  $('status').textContent = 'Updating…';
  try {
    await Promise.allSettled(pending);
    pending = [];
    await work();
    $('status').textContent = 'Ready';
  } catch (error) {
    $('status').textContent = error.message;
  } finally { busy = false; }
}

async function inspect() {
  interests = await api('/interests');
  $('personalise').checked = interests.enabled;
  const selected = $('topic').value;
  $('topic').replaceChildren(...interests.availableTopics.map(topic => new Option(label(topic), topic)));
  if (interests.availableTopics.includes(selected)) $('topic').value = selected;
  topicButtons();
  $('last-update').textContent = interests.lastUpdate ? 'Last evidence ' + new Date(interests.lastUpdate).toLocaleString() : 'No learned feedback yet.';
  const table = node('table');
  const headings = table.createTHead().insertRow();
  for (const title of ['Topic', 'Recent', 'Long', '+ / −']) headings.append(node('th', title));
  const body = table.createTBody();
  for (const [tag, state] of Object.entries(interests.topics).sort(([, a], [, b]) => b.affinity - a.affinity)) {
    const row = body.insertRow();
    for (const value of [label(tag), state.short.toFixed(2), state.long.toFixed(2), state.positive + ' / ' + state.negative]) {
      row.append(node('td', value));
    }
  }
  $('interests').replaceChildren(table);
  $('history').replaceChildren(...interests.recent.map(event => node('li', label(event.type.toLowerCase()) +
    (event.topic ? ' · ' + label(event.topic) : ' · ' + new Date(event.at).toLocaleTimeString()))));
}
function topicButtons() {
  $('follow').textContent = interests.followed.includes($('topic').value) ? 'Unfollow topic' : 'Follow topic';
  $('less').textContent = interests.muted.includes($('topic').value) ? 'Clear show less' : 'Show less';
}
function buttons(post) {
  const actions = node('div', undefined, 'actions');
  for (const [type, title, pressed] of [
    [post.liked ? 'UNLIKE' : 'LIKE', post.liked ? 'Unlike' : 'Like', post.liked],
    [post.saved ? 'UNSAVE' : 'SAVE', post.saved ? 'Unsave' : 'Save', post.saved],
    ['MORE_LIKE_THIS', 'More like this'], ['NOT_INTERESTED', 'Not interested'], ['HIDE', 'Hide'],
  ]) {
    const button = node('button', title);
    if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
    button.addEventListener('click', () => run(async () => {
      await submit(type, { postId: post.id });
      await inspect();
      if (type === 'HIDE' || type === 'NOT_INTERESTED') return showFeed();
      if (type === 'LIKE' || type === 'UNLIKE') post.liked = !post.liked;
      if (type === 'SAVE' || type === 'UNSAVE') post.saved = !post.saved;
      const replacement = buttons(post);
      actions.replaceWith(replacement);
      replacement.querySelector('button:nth-child(' + (['LIKE','UNLIKE'].includes(type) ? '1' :
        ['SAVE','UNSAVE'].includes(type) ? '2' : '3') + ')')?.focus();
    }));
    actions.append(button);
  }
  return actions;
}
function card(post) {
  const item = node('article');
  item.dataset.post = post.id;
  item.dataset.position = post.position;
  item.append(node('p', label(post.postType) + ' · ' + post.author, 'meta'),
    node('h3', post.title), node('p', post.topics.map(label).join(' · '), 'meta'), node('p', post.body), buttons(post));
  const why = node('details');
  why.append(node('summary', 'Why this appeared'), node('p', Object.entries(post.components)
    .map(([key, value]) => key + ' ' + value.toFixed(3)).join(' · ')),
  node('p', 'Scores compare ranking signals. They are not probabilities.'));
  item.append(why);
  return item;
}
async function showFeed(append = false) {
  const start = performance.now();
  const query = new URLSearchParams({ algorithm: $('model').value, limit: '10' });
  if (append) query.set('cursor', cursor);
  else query.set('comparison', '1');
  const feed = await api('/feed?' + query);
  cursor = feed.nextCursor;
  if (!append) {
    observer?.disconnect();
    $('feed').replaceChildren();
    $('comparison').replaceChildren();
    const baseline = new Map(feed.comparisons.P0.map(({ id }, index) => [id, index + 1]));
    for (const [name, rows] of Object.entries(feed.comparisons)) {
      const box = node('details');
      const list = node('ol');
      rows.slice(0, 5).forEach(({ id, title }, index) => {
        const delta = baseline.has(id) ? baseline.get(id) - index - 1 : null;
        list.append(node('li', title + (delta === null ? ' (outside P0 top 10)' : delta ? ' (' + (delta > 0 ? '+' : '') + delta + ')' : '')));
      });
      box.append(node('summary', name), list);
      box.open = name === feed.model;
      $('comparison').append(box);
    }
  }
  if (!observer || !append) observer = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) {
      observer.unobserve(target);
      const promise = submit('IMPRESSION', { postId: target.dataset.post,
        position: Number(target.dataset.position), requestId: target.dataset.request })
        .catch(error => { $('status').textContent = error.message; });
      pending.push(promise);
      promise.finally(() => { pending = pending.filter(item => item !== promise); });
    }
  }, { threshold: 0.25 });
  for (const post of feed.items) {
    const item = card(post);
    item.dataset.request = feed.requestId;
    $('feed').append(item);
    observer.observe(item);
  }
  $('next').hidden = !cursor;
  const coverage = new Set(feed.items.flatMap(post => post.topics)).size;
  $('measurements').textContent = feed.model + ' · ' + coverage + ' topics on this page · ' +
    (performance.now() - start).toFixed(0) + ' ms browser request and render · ' +
    (feed.semanticAvailable ? 'BGE vectors available' : 'No BGE vectors, using fallback scores');
}
async function selectPersona() {
  localStorage.setItem('luvora-discovery-persona', $('persona').value);
  await api('/session', { method: 'POST', body: { persona: $('persona').value } });
  await inspect();
  await showFeed();
  try {
    const results = await api('/lab/results');
    $('experiment').textContent = Object.entries(results.summary).map(([key, value]) =>
      key + ' nDCG@5 ' + value.ndcg5.toFixed(3) + ', topics ' + value.topicCoverage5.toFixed(1)).join(' · ');
  } catch (error) {
    $('experiment').textContent = error.message;
  }
}

$('persona').addEventListener('change', () => run(selectPersona));
$('model').addEventListener('change', () => run(() => showFeed()));
$('refresh').addEventListener('click', () => run(() => showFeed()));
$('next').addEventListener('click', () => run(() => showFeed(true)));
$('topic').addEventListener('change', topicButtons);
$('follow').addEventListener('click', () => run(async () => {
  const topic = $('topic').value;
  await submit(interests.followed.includes(topic) ? 'UNFOLLOW_TOPIC' : 'FOLLOW_TOPIC', { topic });
  await inspect(); await showFeed();
}));
$('less').addEventListener('click', () => run(async () => {
  const topic = $('topic').value;
  await submit(interests.muted.includes(topic) ? 'CLEAR_LESS_TOPIC' : 'LESS_TOPIC', { topic });
  await inspect(); await showFeed();
}));
$('personalise').addEventListener('change', () => run(async () => {
  await api('/interests', { method: 'PATCH', body: { enabled: $('personalise').checked } });
  await inspect(); await showFeed();
}));
$('reset').addEventListener('click', () => run(async () => {
  await api('/interests/reset', { method: 'POST' });
  await inspect(); await showFeed();
}));
run(async () => {
  const personas = await api('/personas');
  $('persona').replaceChildren(...personas.map(({ key, label }) => new Option(label, key)));
  const saved = localStorage.getItem('luvora-discovery-persona');
  $('persona').value = personas.some(({ key }) => key === saved) ? saved : 'new';
  await selectPersona();
});
