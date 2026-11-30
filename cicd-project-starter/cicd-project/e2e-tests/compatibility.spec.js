const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const bank = require('../src/data/compatibilityQuestions');
const personalityBank = require('../src/public/personality/personality-data');
const base = 'https://luvora.test';

test.beforeEach(async ({ page }) => {
  let assessment = null;
  let choice = null;
  let personality = null;
  await page.route(`${base}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (url.pathname === '/api/personality/assessment') {
      if (req.method() === 'POST')
        personality = {
          questionnaire_version: personalityBank.version,
          revision: 1,
          answers: {},
          result: null,
          published: false,
        };
      return json({ assessment: personality });
    }
    if (url.pathname === '/api/compatibility/gender-preference') {
      if (req.method() === 'PUT') choice = req.postDataJSON().choice;
      return json({ choice });
    }
    if (url.pathname === '/api/compatibility/questions')
      return json({
        questions: bank.QUESTIONS,
        categories: bank.CATEGORIES,
        version: bank.QUESTIONNAIRE_VERSION,
      });
    if (url.pathname === '/api/compatibility/assessment') {
      const body = req.postDataJSON();
      if (req.method() === 'GET') return json({ assessment });
      if (req.method() === 'POST') {
        if (assessment) return json({ error: 'Already exists' }, 409);
        assessment = {
          revision: 1,
          questionnaire_version: bank.QUESTIONNAIRE_VERSION,
          answers: {},
          partner_preferences: {},
          skipped_question_ids: [],
          core_completed_at: null,
        };
        return json({ assessment }, 201);
      }
      if (body.revision !== assessment?.revision)
        return json({ error: 'Your answers changed in another tab. Reload first.' }, 409);
      if (req.method() === 'DELETE') {
        assessment = null;
        return route.fulfill({ status: 204 });
      }
      assessment = {
        ...assessment,
        revision: assessment.revision + 1,
        answers: body.answers,
        skipped_question_ids: body.skippedQuestionIds,
        core_completed_at:
          body.action === 'complete' ? new Date().toISOString() : assessment.core_completed_at,
      };
      return json({ assessment });
    }
    let file = url.pathname;
    if (file === '/compatibility/') file = '/compatibility/index.html';
    if (file === '/personality/') file = '/personality/index.html';
    if (
      !/^\/(compatibility|personality)\/[a-z.-]+$/.test(file) &&
      ![
        '/logo.css',
        '/assets/luvora-logo.png',
        '/assets/luvora-happy.png',
        '/assets/luvora-curious.png',
      ].includes(file)
    )
      return route.fulfill({ status: 404, body: 'Not found' });
    const body = await fs.readFile(path.join(__dirname, '../src/public', file));
    const contentType = file.endsWith('.js')
      ? 'application/javascript'
      : file.endsWith('.css')
        ? 'text/css'
        : file.endsWith('.png')
          ? 'image/png'
          : 'text/html';
    return route.fulfill({ body, contentType });
  });
});

async function selectGender(page, choice) {
  await page.getByRole('radio', { name: choice, exact: true }).check();
  await page.locator('#gender-form button').click();
}

test('autosaves, resumes, edits preferences, completes 15 questions and deletes', async ({
  page,
}) => {
  await page.goto(`${base}/compatibility/`);
  await selectGender(page, 'Female');
  await expect(page.locator('#position')).toHaveText('Question 1 of 15');
  await expect(page.getByRole('button', { name: 'Skip', exact: true })).toHaveCount(0);
  await page.locator('#options input').first().check();
  await expect(page.locator('#save-status')).toHaveText('Saved.');
  await page.reload();
  await expect(page.locator('#position')).toHaveText('Question 2 of 15');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#options input').first()).toBeChecked();
  await expect(page.locator('#preferences')).toHaveCount(0);
  for (let i = 0; i < 15; i += 1) {
    await expect(page.locator('#position')).toHaveText(`Question ${i + 1} of 15`);
    await page.locator('#options input').first().check();
    await page.locator('#next').click();
  }
  await expect(page).toHaveURL(`${base}/compatibility/enhance.html`);
  await expect(page.getByRole('heading', { name: 'Discover your MBTI character.' })).toBeVisible();
  await expect(page.locator('#management')).toBeHidden();
  await expect(page.getByRole('link', { name: /five more/i })).toHaveCount(0);
  await expect(page.locator('#find-character')).toHaveAttribute('href', '/personality/?start=1');
  await expect(page.locator('#matches')).toHaveAttribute('href', '/discovery/?view=matches');
  await page.goto(`${base}/compatibility/enhance.html?manage=1`);
  await page.locator('#core').click();
  await expect(page.getByRole('radio', { name: 'Female', exact: true })).toBeChecked();
  await selectGender(page, 'Both');
  await expect(page.locator('#position')).toHaveText('Question 1 of 15');
  await page.goto(`${base}/compatibility/enhance.html?manage=1`);
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#delete').click();
  await expect(page.locator('#delete')).toBeHidden();
});

test('mobile layout fits and missing answers cannot continue', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/compatibility/`);
  await selectGender(page, 'Female');
  await page.locator('#next').click();
  await expect(page.locator('#notice')).toContainText('Choose an answer');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('stale tab cannot overwrite a newer saved answer', async ({ page }) => {
  await page.goto(`${base}/compatibility/`);
  await selectGender(page, 'Female');
  await expect(page.locator('#quiz')).toBeVisible();
  await page.evaluate(async () => {
    const { assessment } = await (await fetch('/api/compatibility/assessment')).json();
    await fetch('/api/compatibility/assessment', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: assessment.revision,
        action: 'draft',
        answers: { 'goals-01': ['casual'] },
        partnerPreferences: {},
        skippedQuestionIds: [],
      }),
    });
  });
  await page.locator('#options input').first().check();
  await expect(page.locator('#notice')).toContainText('another tab');
  await expect(page.locator('#next')).toBeDisabled();
  await expect(page.locator('#retry')).toBeVisible();
});

test('keyboard gender selection and multiple-answer questions remain usable', async ({ page }) => {
  await page.goto(`${base}/compatibility/`);
  await page.getByRole('radio', { name: 'Male', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Female', exact: true })).toBeChecked();
  await page.locator('#gender-form button').click();
  const index = bank.QUESTIONS.findIndex((question) => question.maxSelections > 1);
  for (let current = 0; current < index; current++) {
    await expect(page.locator('#position')).toHaveText(`Question ${current + 1} of 15`);
    await page.locator('#options input').first().check();
    await page.locator('#next').click();
  }
  await expect(page.locator('#position')).toHaveText(`Question ${index + 1} of 15`);
  const question = bank.QUESTIONS[index];
  const choices = page.locator('#options input[type="checkbox"]');
  await expect(choices).toHaveCount(question.options.length);
  for (let current = 0; current < question.maxSelections; current++)
    await choices.nth(current).check();
  await expect(page.locator('#save-status')).toHaveText('Saved.');
  await choices.nth(question.maxSelections).check();
  await expect(page.locator('#notice')).toContainText('Choose no more than');
  await choices.nth(question.maxSelections).uncheck();
  await expect(page.locator('#save-status')).toHaveText('Saved.');
  const answers = await page.evaluate(
    async () => (await (await fetch('/api/compatibility/assessment')).json()).assessment.answers,
  );
  expect(answers[question.id]).toHaveLength(question.maxSelections);
});

test('the MBTI invitation requires completed core answers', async ({ page }) => {
  await page.goto(`${base}/compatibility/enhance.html`);
  await expect(page).toHaveURL(`${base}/compatibility/`);
  await expect(page.locator('#gender-form')).toBeVisible();
});

test('Find my character starts a new optional quiz and resumes saved answers', async ({ page }) => {
  await page.goto(`${base}/compatibility/`);
  await page.evaluate(async () => {
    const assessment = (await (await fetch('/api/compatibility/assessment')).json()).assessment;
    await fetch('/api/compatibility/assessment', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: assessment.revision,
        action: 'complete',
        answers: {},
        skippedQuestionIds: [],
      }),
    });
  });
  await page.goto(`${base}/compatibility/enhance.html`);
  await expect(page.locator('#find-character')).toBeVisible();
  await expect(page.locator('#delete')).toBeHidden();
  await page.locator('#find-character').click();
  await expect(page).toHaveURL(`${base}/personality/?start=1`);
  await expect(page.locator('#quiz')).toBeVisible();
  await expect(page.locator('#invitation')).toBeHidden();
  await expect(page.locator('#questions > *')).toHaveCount(5);

  const answers = Object.fromEntries(
    personalityBank.displayQuestions.slice(0, 5).map((q) => [q.id, 1]),
  );
  let creates = 0;
  await page.route('**/api/personality/assessment', (route) => {
    if (route.request().method() === 'POST') creates += 1;
    return route.fulfill({
      json: {
        assessment: {
          questionnaire_version: personalityBank.version,
          revision: 2,
          answers,
          result: null,
          published: false,
        },
      },
    });
  });
  await page.reload();
  await expect(page.locator('#quiz')).toBeVisible();
  await expect(page.locator('#page-count')).toContainText('2');
  expect(creates).toBe(0);
});

test('invitation lookup failures offer retry and fit a small viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let failing = true;
  await page.route('**/api/compatibility/assessment', (route) =>
    route.fulfill(
      failing
        ? { status: 503, json: { error: 'Temporarily unavailable.' } }
        : { json: { assessment: { core_completed_at: '2026-12-01' } } },
    ),
  );
  await page.goto(`${base}/compatibility/enhance.html`);
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#content')).toBeHidden();
  failing = false;
  await page.locator('#retry').click();
  await expect(page.locator('#invitation')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
