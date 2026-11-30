const { version, displayQuestions, dimensions, choices, characters } = window.LuvoraPersonality;

const PAGE_SIZE = 5;
const API_URL = '/api/personality/assessment';

const state = {
  assessment: null,
  answers: {},
  page: 0,
  screen: 'invitation',
  busy: false,
  dirty: false,
};

const screens = ['invitation', 'quiz', 'result'];

function element(selector) {
  return document.querySelector(selector);
}

function showNotice(message = '', error = false) {
  const notice = element('#notice');
  notice.textContent = message;
  notice.classList.toggle('error', error);
}

function showScreen(name) {
  state.screen = name;
  document.body.classList.toggle('quiz-active', name === 'quiz');
  document.body.classList.toggle('result-active', name === 'result');

  for (const screen of screens) {
    element(`#${screen}`).hidden = screen !== name;
  }

  window.scrollTo({ top: 0, behavior: 'auto' });
}

function adoptAssessment(assessment) {
  state.assessment = assessment;
  state.answers = { ...(assessment?.answers || {}) };
  state.dirty = false;
}

async function request(method, body, url = API_URL) {
  const options = {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
  };

  if (body !== undefined) {
    options.body = JSON.stringify(body);
  }

  const response = await fetch(url, options);

  if (response.status === 204) {
    return null;
  }

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || 'The request failed. Please try again.');
  }

  return data.assessment;
}

async function perform(action) {
  if (state.busy) return;

  state.busy = true;
  showNotice('');

  const controls = Array.from(document.querySelectorAll('button, input, select'));

  const previousDisabled = controls.map((control) => control.disabled);

  controls.forEach((control) => {
    control.disabled = true;
  });

  try {
    await action();
  } catch (error) {
    showNotice(error.message, true);
    element('#notice').scrollIntoView({ block: 'nearest' });
  } finally {
    controls.forEach((control, index) => {
      control.disabled = previousDisabled[index];
    });

    state.busy = false;
  }
}

function firstUnansweredPage() {
  const index = displayQuestions.findIndex((question) => state.answers[question.id] === undefined);

  return index < 0 ? 0 : Math.floor(index / PAGE_SIZE);
}

function updateSaveStatus(saving = false) {
  const status = element('#quiz-save-status');
  const saved = !state.dirty && Object.keys(state.answers).length > 0;
  status.dataset.saved = String(saved && !saving);
  status.textContent = saving
    ? 'Saving…'
    : state.dirty
      ? 'Unsaved changes'
      : saved
        ? 'Answers saved'
        : 'Progress saves when you continue';
}

function updateProgress() {
  const count = Object.keys(state.answers).length;
  const progress = element('#progress');

  element('#answer-count').textContent = `${count} of 100 answered`;
  element('#page-count').textContent =
    `Page ${state.page + 1} of ${displayQuestions.length / PAGE_SIZE}`;

  progress.value = count;
  progress.textContent = `${count} of 100 answered`;
  updateSaveStatus();
}

function renderQuiz() {
  const container = element('#questions');
  container.replaceChildren();

  const start = state.page * PAGE_SIZE;
  const questions = displayQuestions.slice(start, start + PAGE_SIZE);

  for (const [index, question] of questions.entries()) {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'question';

    const legend = document.createElement('legend');
    legend.textContent = `${start + index + 1}. ${question.text}`;
    fieldset.append(legend);

    const row = document.createElement('div');
    row.className = 'question-content';
    const statement = document.createElement('p');
    statement.className = 'question-text';
    statement.textContent = legend.textContent;
    statement.setAttribute('aria-hidden', 'true');
    row.append(statement);

    const scale = document.createElement('div');
    scale.className = 'answer-scale';

    for (const choice of choices) {
      const label = document.createElement('label');
      label.className = 'answer-option';

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `question-${question.id}`;
      input.value = String(choice.value);
      input.required = true;
      input.checked = state.answers[question.id] === choice.value;

      const caption = document.createElement('span');
      caption.textContent = choice.label;

      input.addEventListener('change', () => {
        state.answers[question.id] = choice.value;

        state.dirty = true;
        updateProgress();
      });

      label.append(input, caption);
      scale.append(label);
    }

    row.append(scale);
    fieldset.append(row);
    container.append(fieldset);
  }

  element('#next-label').textContent = state.page === 19 ? 'See my result' : 'Continue';

  updateProgress();
  showScreen('quiz');
  element('#quiz-title').focus({ preventScroll: true });
}

async function saveAssessment(action) {
  updateSaveStatus(true);
  try {
    const assessment = await request('PUT', {
      revision: state.assessment.revision,
      action,
      answers: state.answers,
    });

    adoptAssessment(assessment);
  } finally {
    updateSaveStatus();
  }
}

async function saveDraftIfNeeded() {
  if (state.dirty) {
    await saveAssessment('draft');
  }
}

function renderInvitation() {
  const assessment = state.assessment;
  const count = Object.keys(state.answers).length;

  element('#start').textContent = assessment
    ? `Resume quiz · ${count}/100 answered`
    : 'Take the personality quiz';

  element('#view-result').hidden = !assessment?.result;
  showScreen('invitation');
}

const traitNames = {
  E: 'Extraverted',
  I: 'Introverted',
  S: 'Observant',
  N: 'Intuitive',
  T: 'Thinking',
  F: 'Feeling',
  J: 'Judging',
  P: 'Prospecting',
};

function renderBreakdown(result) {
  const container = element('#breakdown');
  container.replaceChildren();

  for (const item of result.breakdown) {
    const dimension = dimensions.find((entry) => entry.key === item.key);
    const negative = item.letter === dimension.negative;
    const preferred = negative ? dimension.negative : dimension.positive;
    const opposite = negative ? dimension.positive : dimension.negative;
    const percent = negative ? 100 - item.positivePercent : item.positivePercent;
    const balanced = item.letter === 'X';
    const detail = balanced ? 'Equal score' : item.close ? 'Slight preference' : 'Preference';

    const row = document.createElement('div');
    row.className = 'dimension';
    row.dataset.dimension = item.key;
    row.dataset.balanced = String(balanced);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', `${dimension.name}: ${detail.toLowerCase()}`);

    const heading = document.createElement('div');
    heading.className = 'dimension-heading';
    const preference = document.createElement('strong');
    preference.textContent = `${percent}% ${traitNames[preferred]}`;
    const other = document.createElement('span');
    other.textContent = balanced
      ? `${100 - percent}% ${traitNames[opposite]}`
      : traitNames[opposite];
    heading.append(preference, other);

    const bar = document.createElement('div');
    bar.className = 'dimension-bar';
    bar.setAttribute('role', 'meter');
    bar.setAttribute('aria-label', `${dimension.name}: ${traitNames[preferred]}`);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-valuenow', String(percent));
    bar.setAttribute(
      'aria-valuetext',
      `${percent}% ${traitNames[preferred]}, ${100 - percent}% ${traitNames[opposite]}. ${detail}.`,
    );
    const fill = document.createElement('span');
    fill.style.width = `${percent}%`;
    bar.append(fill);
    row.append(heading, bar);
    container.append(row);
  }
}

function renderMascot(type, character) {
  const image = element('#mascot-image');
  const symbol = element('#mascot-symbol');
  const catalog = window.LuvoraMascots;
  image.hidden = true;
  symbol.hidden = true;
  image.classList.toggle('mascot-atlas', Boolean(character));
  image.style.setProperty('--mascot-column', character?.column || 0);
  image.style.setProperty('--mascot-row', character?.row || 0);
  image.alt = character ? `${type} ${character.name} Luvora mascot` : 'Luvora personality mascot';
  image.onload = () => {
    image.hidden = false;
    symbol.hidden = true;
  };
  image.onerror = () => {
    if (image.classList.contains('mascot-atlas')) {
      image.classList.remove('mascot-atlas');
      image.alt = 'Luvora personality mascot';
      image.src = catalog.neutral;
    } else {
      image.hidden = true;
      symbol.hidden = false;
    }
  };
  image.src = character ? catalog.atlas : catalog.neutral;
}

function renderResult() {
  const result = state.assessment.result;
  const character = window.LuvoraMascots.characters[result.type];
  const description = characters[result.type]?.description;
  const published = state.assessment.published;
  const balanced = result.type.includes('X');

  element('#result').dataset.theme = character?.theme || 'balanced';
  element('#result-type').textContent = result.type;
  element('#result-group').textContent = character?.group || 'Balanced';
  element('#result-name').textContent = character?.name || 'Your preferences are balanced';
  element('#result-description').textContent =
    description || 'An X means your answers scored equally on that dimension.';
  renderMascot(result.type, character);
  renderBreakdown(result);

  element('#publish').hidden = published || balanced;
  element('#mbti-comparison').hidden =
    !published || balanced || !Object.hasOwn(state.assessment, 'allow_mbti_comparison');
  element('#allow-mbti-comparison').checked = state.assessment.allow_mbti_comparison === true;
  element('#published-status').dataset.published = String(published);
  element('#published-status').textContent = published
    ? 'Added to your profile'
    : balanced
      ? 'Your answers are saved. An X marks an equal score.'
      : 'Your result is saved privately.';
  element('#assessment-options').open = false;
  showScreen('result');
  element('#result-type').focus({ preventScroll: true });
}

async function openQuiz() {
  if (!state.assessment) adoptAssessment(await request('POST'));
  state.page = firstUnansweredPage();
  renderQuiz();
}

element('#start').addEventListener('click', () => {
  void perform(openQuiz);
});

element('#view-result').addEventListener('click', renderResult);

element('#quiz-form').addEventListener('submit', (event) => {
  event.preventDefault();

  void perform(async () => {
    if (state.page < 19) {
      await saveDraftIfNeeded();
      state.page += 1;
      renderQuiz();
    } else {
      await saveAssessment('complete');
      renderResult();
    }
  });
});

element('#back').addEventListener('click', () => {
  void perform(async () => {
    await saveDraftIfNeeded();

    if (state.page === 0) {
      renderInvitation();
    } else {
      state.page -= 1;
      renderQuiz();
    }
  });
});

element('#save-exit').addEventListener('click', () => {
  void perform(async () => {
    await saveDraftIfNeeded();
    renderInvitation();
    showNotice('Your progress is saved.');
  });
});

element('#publish').addEventListener('click', () => {
  void perform(async () => {
    await saveAssessment('publish');
    renderResult();
    showNotice('Your personality type has been added to your profile.');
  });
});

element('#allow-mbti-comparison').addEventListener('change', ({ currentTarget: control }) => {
  const enabled = control.checked;
  void perform(async () => {
    state.assessment = await request('PUT', { enabled }, '/api/personality/matching');
    showNotice('MBTI comparison preference saved.');
  }).finally(() => {
    control.checked = state.assessment.allow_mbti_comparison === true;
  });
});

element('#edit').addEventListener('click', () => {
  state.page = 0;
  renderQuiz();
});

element('#delete').addEventListener('click', () => {
  const confirmed = window.confirm(
    'Delete all quiz answers and remove the personality type published by this assessment?',
  );

  if (!confirmed) return;

  void perform(async () => {
    await request('DELETE', {
      revision: state.assessment.revision,
    });

    adoptAssessment(null);
    state.page = 0;
    renderInvitation();
    showNotice('Your assessment has been deleted.');
  });
});

window.addEventListener('beforeunload', (event) => {
  if (state.dirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});

void perform(async () => {
  const assessment = await request('GET');

  if (assessment && assessment.questionnaire_version !== version) {
    throw new Error('This questionnaire version is no longer supported.');
  }

  adoptAssessment(assessment);

  if (assessment?.result) {
    renderResult();
  } else if (new URLSearchParams(window.location.search).get('start') === '1') {
    await openQuiz();
  } else {
    renderInvitation();
  }
});
