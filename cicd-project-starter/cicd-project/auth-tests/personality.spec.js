const { test, expect } = require('@playwright/test');
const bank = require('../src/public/personality/personality-data');
const { calculateResult } = require('../src/services/personality/personality.scoring');

async function fixture(page, answers = {}) {
  const state = {
    assessment: {
      questionnaire_version: bank.version,
      revision: 1,
      answers,
      result: null,
      published: false,
    },
    writes: [],
    failNext: false,
  };
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 404, json: { error: 'Unexpected API request.' } }),
  );
  await page.route('**/api/personality/assessment', (route) => {
    const request = route.request();
    if (request.method() === 'GET')
      return route.fulfill({ json: { assessment: state.assessment } });
    const body = request.postDataJSON();
    state.writes.push(body);
    if (state.failNext) {
      state.failNext = false;
      return route.fulfill({ status: 503, json: { error: 'Unable to save. Please try again.' } });
    }
    if (body.revision !== state.assessment.revision)
      return route.fulfill({
        status: 409,
        json: { error: 'Your answers changed in another tab.' },
      });
    state.assessment = {
      ...state.assessment,
      answers: body.answers,
      revision: state.assessment.revision + 1,
      result: body.action === 'complete' ? calculateResult(body.answers) : null,
    };
    return route.fulfill({ json: { assessment: state.assessment } });
  });
  return state;
}

async function answerPage(page, value = 1) {
  for (const question of await page.locator('.question').all())
    await question.locator(`input[value="${value}"]`).check();
}

test('compact quiz supports keyboard answers, validation, saving and resuming', async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  const state = await fixture(page);
  await page.goto('/personality/?start=1');
  await expect(page.locator('#questions .question')).toHaveCount(5);
  await expect(page.getByRole('group').first()).toHaveAccessibleName(
    `1. ${bank.displayQuestions[0].text}`,
  );
  await expect(page.getByRole('radio')).toHaveCount(25);
  await expect(page.locator('#quiz-save-status')).toHaveText('Progress saves when you continue');
  await page.locator('#next').click();
  await expect(page.locator('#page-count')).toHaveText('Page 1 of 20');
  expect(state.writes).toHaveLength(0);

  const first = page.getByRole('group').first();
  await first.getByRole('radio', { name: 'Strongly disagree', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(first.getByRole('radio', { name: 'Disagree', exact: true })).toBeChecked();
  await expect(page.locator('#answer-count')).toHaveText('1 of 100 answered');
  await expect(page.locator('#quiz-save-status')).toHaveText('Unsaved changes');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (!isMobile) {
    await expect(page.locator('.quiz-companion')).toBeVisible();
    expect(
      await page.locator('#next').evaluate((button) => button.getBoundingClientRect().bottom),
    ).toBeLessThanOrEqual(768);
  }

  const initialViewport = page.viewportSize();
  for (const width of isMobile ? [320, 390] : [1024, 1440]) {
    await page.setViewportSize({ width, height: initialViewport.height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await page.setViewportSize(initialViewport);

  await answerPage(page);
  await page.locator('#next').click();
  await expect(page.locator('#page-count')).toHaveText('Page 2 of 20');
  await expect(page.locator('#quiz-save-status')).toHaveText('Answers saved');
  expect(Object.keys(state.assessment.answers)).toHaveLength(5);
  await page.locator('#back').click();
  await expect(page.locator('#page-count')).toHaveText('Page 1 of 20');
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(5);
  await page.locator('#save-exit').click();
  await expect(page.locator('#invitation')).toBeVisible();
  await page.reload();
  await expect(page.locator('#page-count')).toHaveText('Page 2 of 20');
  expect(state.writes).toHaveLength(1);
});

test('failed saves retain answers and retry with the current revision', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/personality/?start=1');
  await expect(page.locator('.question')).toHaveCount(5);
  await answerPage(page, -2);
  state.failNext = true;
  await page.locator('#next').click();
  await expect(page.locator('#notice')).toContainText('Unable to save');
  await expect(page.locator('#page-count')).toHaveText('Page 1 of 20');
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(5);
  await expect(page.locator('#quiz-save-status')).toHaveText('Unsaved changes');
  await page.locator('#next').click();
  await expect(page.locator('#page-count')).toHaveText('Page 2 of 20');
  expect(state.writes.map((body) => body.revision)).toEqual([1, 1]);
  expect(Object.values(state.assessment.answers)).toEqual([-2, -2, -2, -2, -2]);
});

test('a stale save cannot overwrite newer answers', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/personality/?start=1');
  await expect(page.locator('.question')).toHaveCount(5);
  state.assessment = {
    ...state.assessment,
    revision: 2,
    answers: { [bank.displayQuestions[0].id]: -1 },
  };
  await answerPage(page);
  await page.locator('#next').click();
  await expect(page.locator('#notice')).toContainText('another tab');
  expect(state.assessment.answers).toEqual({ [bank.displayQuestions[0].id]: -1 });
  await expect(page.locator('#page-count')).toHaveText('Page 1 of 20');
  await expect(page.locator('#quiz-save-status')).toHaveText('Unsaved changes');
});

test('all twenty pages finish directly at the answer-based result', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  const state = await fixture(page);
  await page.goto('/personality/?start=1');
  for (let index = 0; index < 20; index++) {
    await expect(page.locator('#page-count')).toHaveText(`Page ${index + 1} of 20`);
    await expect(page.locator('.question')).toHaveCount(5);
    if (!isMobile) {
      const layout = await page.evaluate(() => ({
        documentHeight: document.documentElement.scrollHeight,
        lastQuestionBottom: document.querySelector('.question:last-child').getBoundingClientRect()
          .bottom,
        navigationTop: document.querySelector('.quiz-navigation').getBoundingClientRect().top,
      }));
      expect(layout.documentHeight).toBeLessThanOrEqual(768);
      expect(layout.lastQuestionBottom).toBeLessThanOrEqual(layout.navigationTop);
    }
    for (const question of bank.displayQuestions.slice(index * 5, index * 5 + 5)) {
      const dimension = bank.dimensions.find((item) => item.key === question.dimension);
      const preferredDirection = 'INFP'.includes(dimension.positive) ? 1 : -1;
      await page
        .locator(
          `input[name="question-${question.id}"][value="${2 * question.direction * preferredDirection}"]`,
        )
        .check();
    }
    if (index === 19) await expect(page.locator('#next-label')).toHaveText('See my result');
    await page.locator('#next').click();
  }
  await expect(page.locator('#result')).toBeVisible();
  await expect(page.locator('#result-type')).toHaveText('INFP');
  await expect(page.locator('#quiz')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Review your answers.' })).toHaveCount(0);
  expect(state.writes).toHaveLength(20);
  expect(state.writes.at(-1).action).toBe('complete');
  expect(Object.keys(state.assessment.answers)).toHaveLength(100);
  expect(state.assessment.result.type).toBe('INFP');
});
