'use strict';
(() => {
  const el = (id) => document.getElementById(id);
  const editing = new URLSearchParams(window.location.search).get('edit') === '1';
  let genderChoice;
  let questions = [];
  let categories = {};
  let assessment;
  let index = 0;
  let busy = false;
  let dirty = false;
  let conflicted = false;
  let timer;

  async function request(path, method = 'GET', body) {
    const response = await fetch(`/api/compatibility${path}`, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (response.status === 401) window.location.replace('/login');
    if (data.code === 'MFA_REQUIRED') window.location.replace('/auth/security.html');
    if (!response.ok) {
      const error = new Error(data.error || 'The request failed.');
      error.status = response.status;
      throw error;
    }
    return data;
  }
  function setBusy(value) {
    busy = value;
    el('choices').disabled = value || conflicted;
    el('back').disabled = value || conflicted;
    el('next').disabled = value || conflicted;
  }
  function option(container, option, name, checked, multiple) {
    const label = document.createElement('label');
    label.className = 'option';
    const input = document.createElement('input');
    input.type = multiple ? 'checkbox' : 'radio';
    input.name = name;
    input.value = option.value;
    input.checked = checked;
    const text = document.createElement('span');
    text.className = 'option-label';
    text.textContent = option.label;
    const indicator = document.createElement('span');
    indicator.className = 'selection-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    label.append(input, indicator, text);
    container.append(label);
  }
  function saveStatus(message, state = '') {
    el('save-status').textContent = message;
    el('save-status').dataset.state = state;
  }
  function progress() {
    el('progress').max = questions.length;
    el('progress').value = questions.filter((q) => assessment.answers[q.id]?.length).length;
  }
  function render(focus = false) {
    const q = questions[index];
    el('quiz').hidden = false;
    el('category').textContent = categories[q.category].label;
    el('position').textContent = `Question ${index + 1} of ${questions.length}`;
    el('question').textContent = q.text;
    el('instruction').textContent =
      q.maxSelections === 1 ? 'Choose one answer.' : `Choose up to ${q.maxSelections} answers.`;
    el('options').replaceChildren();
    for (const item of q.options) {
      option(
        el('options'),
        item,
        'answer',
        (assessment.answers[q.id] || []).includes(item.value),
        q.maxSelections > 1,
      );
    }
    el('next-label').textContent = index === questions.length - 1 ? 'Finish and save' : 'Continue';
    saveStatus(
      assessment.answers[q.id]?.length ? 'Saved.' : 'Answers save automatically.',
      assessment.answers[q.id]?.length ? 'saved' : '',
    );
    progress();
    setBusy(false);
    if (focus) el('question').focus();
  }
  function readForm() {
    const q = questions[index];
    const selected = [...el('options').querySelectorAll('input:checked')].map(
      (input) => input.value,
    );
    if (selected.length > q.maxSelections)
      throw new Error(`Choose no more than ${q.maxSelections} answers.`);
    const answers = { ...assessment.answers };
    if (selected.length) answers[q.id] = selected;
    else delete answers[q.id];
    return { answers, selected };
  }
  async function save(direction = 0) {
    clearTimeout(timer);
    if (busy || conflicted) return;
    el('notice').textContent = '';
    el('retry').hidden = true;
    try {
      const form = readForm();
      if (direction > 0 && !form.selected.length)
        throw new Error('Choose an answer before continuing.');
      const complete = direction > 0 && index === questions.length - 1;
      setBusy(true);
      saveStatus('Saving…', 'saving');
      const result = await request('/assessment', 'PUT', {
        revision: assessment.revision,
        action: complete ? 'complete' : 'draft',
        answers: form.answers,
        skippedQuestionIds: [],
      });
      assessment = result.assessment;
      dirty = false;
      progress();
      saveStatus('Saved.', 'saved');
      if (complete) {
        setBusy(false);
        window.location.assign('./enhance.html');
      } else if (direction) {
        if (direction < 0 && index === 0) showGender();
        else {
          index += direction;
          render(true);
        }
      }
    } catch (error) {
      el('notice').textContent = error.message;
      saveStatus('Not saved. Your selection is still on this page.', 'error');
      conflicted = error.status === 409;
      el('retry').hidden = !error.status && !conflicted;
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    clearTimeout(timer);
    conflicted = false;
    dirty = false;
    el('gender-form').hidden = true;
    el('loading').hidden = false;
    el('quiz').hidden = true;
    el('notice').textContent = '';
    el('retry').hidden = true;
    try {
      const [bank, saved] = await Promise.all([request('/questions'), request('/assessment')]);
      questions = bank.questions;
      categories = bank.categories;
      assessment = saved.assessment;
      if (!assessment) {
        try {
          assessment = (await request('/assessment', 'POST')).assessment;
        } catch (error) {
          if (error.status !== 409) throw error;
          assessment = (await request('/assessment')).assessment;
        }
      }
      if (!assessment || assessment.questionnaire_version !== bank.version)
        throw new Error('Could not load a supported assessment.');
      genderChoice = (await request('/gender-preference')).choice;
      const next = questions.findIndex((q) => !assessment.answers[q.id]?.length);
      index = editing || next < 0 ? 0 : next;
      if (!genderChoice || editing || (!assessment.core_completed_at && next === 0)) showGender();
      else openQuestions();
    } catch (error) {
      el('notice').textContent = error.message;
      el('retry').hidden = false;
    } finally {
      el('loading').hidden = true;
    }
  }
  function showGender() {
    el('quiz').hidden = true;
    el('gender-form').hidden = false;
    for (const input of el('gender-choices').querySelectorAll('input')) {
      input.checked = input.value === genderChoice;
    }
    el('gender-heading').focus();
  }
  function openQuestions() {
    el('gender-form').hidden = true;
    if (assessment.core_completed_at && !editing) window.location.replace('./enhance.html');
    else render(true);
  }
  el('gender-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const choice = new FormData(event.currentTarget).get('gender-choice');
    busy = true;
    el('gender-choices').disabled = true;
    el('notice').textContent = '';
    try {
      if (choice !== genderChoice) {
        genderChoice = (await request('/gender-preference', 'PUT', { choice })).choice;
      }
      openQuestions();
    } catch (error) {
      el('notice').textContent = error.message;
    } finally {
      busy = false;
      el('gender-choices').disabled = false;
    }
  });
  el('answer-form').addEventListener('change', () => {
    dirty = true;
    saveStatus('Unsaved changes…');
    clearTimeout(timer);
    timer = setTimeout(() => save(), 600);
  });
  el('answer-form').addEventListener('submit', (event) => {
    event.preventDefault();
    save(1);
  });
  el('back').addEventListener('click', () => {
    save(-1);
  });
  el('retry').addEventListener('click', () => {
    if (!dirty || window.confirm('Reload saved answers? Unsaved selections will be lost.')) load();
  });
  window.addEventListener('beforeunload', (event) => {
    if (dirty || busy) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  load();
})();
