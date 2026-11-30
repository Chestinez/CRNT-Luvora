const { test, expect } = require('@playwright/test');
const bank = require('../src/public/personality/personality-data');
const { calculateResult } = require('../src/services/personality/personality.scoring');

function answersFor(type) {
  return Object.fromEntries(
    bank.questions.map((question) => {
      const axis = bank.dimensions.findIndex((dimension) => dimension.key === question.dimension);
      const preference = type[axis];
      return [
        question.id,
        preference === 'X'
          ? 0
          : question.direction * (preference === bank.dimensions[axis].positive ? 1 : -1),
      ];
    }),
  );
}

async function fixture(page, type = 'INTJ', published = true) {
  const answers = answersFor(type);
  const state = {
    assessment: {
      questionnaire_version: bank.version,
      revision: 1,
      answers,
      result: calculateResult(answers),
      published,
      allow_mbti_comparison: false,
    },
    writes: [],
    comparisons: [],
    failPublish: false,
    failComparison: false,
    failDelete: false,
  };
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 404, json: { error: 'Unexpected API request.' } }),
  );
  await page.route('**/api/personality/assessment', (route) => {
    const request = route.request();
    if (request.method() === 'GET')
      return route.fulfill({ json: { assessment: state.assessment } });
    const body = request.postDataJSON();
    state.writes.push({ method: request.method(), ...body });
    if (body.revision !== state.assessment?.revision)
      return route.fulfill({
        status: 409,
        json: { error: 'Your answers changed in another tab.' },
      });
    if (request.method() === 'DELETE') {
      if (state.failDelete) {
        state.failDelete = false;
        return route.fulfill({
          status: 503,
          json: { error: 'Deletion is temporarily unavailable.' },
        });
      }
      state.assessment = null;
      return route.fulfill({ status: 204 });
    }
    if (state.failPublish) {
      state.failPublish = false;
      return route.fulfill({
        status: 503,
        json: { error: 'Unable to publish. Please try again.' },
      });
    }
    state.assessment = {
      ...state.assessment,
      revision: state.assessment.revision + 1,
      published: body.action === 'publish',
    };
    return route.fulfill({ json: { assessment: state.assessment } });
  });
  await page.route('**/api/personality/matching', (route) => {
    const { enabled } = route.request().postDataJSON();
    state.comparisons.push(enabled);
    if (state.failComparison) {
      state.failComparison = false;
      return route.fulfill({ status: 503, json: { error: 'Unable to save this preference.' } });
    }
    state.assessment = { ...state.assessment, allow_mbti_comparison: enabled };
    return route.fulfill({ json: { assessment: state.assessment } });
  });
  return state;
}

test('all sixteen results load their corresponding mascot cell, role and group color', async ({
  page,
}) => {
  const state = await fixture(page);
  const groups = [
    [
      'analyst',
      [
        ['INTJ', 'Architect'],
        ['INTP', 'Logician'],
        ['ENTJ', 'Commander'],
        ['ENTP', 'Debater'],
      ],
    ],
    [
      'diplomat',
      [
        ['INFJ', 'Advocate'],
        ['INFP', 'Mediator'],
        ['ENFJ', 'Protagonist'],
        ['ENFP', 'Campaigner'],
      ],
    ],
    [
      'sentinel',
      [
        ['ISTJ', 'Logistician'],
        ['ISFJ', 'Defender'],
        ['ESTJ', 'Executive'],
        ['ESFJ', 'Consul'],
      ],
    ],
    [
      'explorer',
      [
        ['ISTP', 'Virtuoso'],
        ['ISFP', 'Adventurer'],
        ['ESTP', 'Entrepreneur'],
        ['ESFP', 'Entertainer'],
      ],
    ],
  ];
  for (const [row, [theme, types]] of groups.entries()) {
    for (const [column, [type, role]] of types.entries()) {
      const answers = answersFor(type);
      state.assessment = { ...state.assessment, answers, result: calculateResult(answers) };
      await page.goto('/personality/');
      await expect(page.locator('#result-name')).toHaveText(`The ${role}`);
      await expect(page.locator('#result')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('#mascot-image')).toBeVisible();
      await expect(page.locator('#mascot-image')).toHaveAttribute(
        'alt',
        `${type} The ${role} Luvora mascot`,
      );
      expect(
        await page.locator('#mascot-image').evaluate((image) => ({
          loaded: image.complete && image.naturalWidth > 0,
          row: image.style.getPropertyValue('--mascot-row'),
          column: image.style.getPropertyValue('--mascot-column'),
        })),
      ).toEqual({ loaded: true, row: String(row), column: String(column) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  }
});

test('preference bars use actual scores and matching consent persists or rolls back on failure', async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  const state = await fixture(page);
  await page.goto('/personality/');
  await expect(page.locator('#result-type')).toHaveText('INTJ');
  await expect(page.locator('#breakdown .dimension-heading strong')).toHaveText([
    '75% Introverted',
    '75% Intuitive',
    '75% Thinking',
    '75% Judging',
  ]);
  for (const meter of await page.getByRole('meter').all())
    await expect(meter).toHaveAttribute('aria-valuenow', '75');
  if (!isMobile)
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
      768,
    );
  const viewport = page.viewportSize();
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: viewport.height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await page.setViewportSize(viewport);
  const comparison = page.getByRole('switch', { name: 'Show MBTI similarity in matches' });
  state.failComparison = true;
  await comparison.check();
  await expect(page.locator('#notice')).toContainText('Unable to save this preference');
  await expect(comparison).not.toBeChecked();
  await comparison.check();
  await expect(page.locator('#notice')).toContainText('preference saved');
  expect(state.assessment.allow_mbti_comparison).toBe(true);
  await page.reload();
  await expect(comparison).toBeChecked();
  await comparison.uncheck();
  await expect(page.locator('#notice')).toContainText('preference saved');
  expect(state.assessment.allow_mbti_comparison).toBe(false);
  expect(state.comparisons).toEqual([true, true, false]);
  await expect(page.locator('#continue-matches')).toHaveAttribute(
    'href',
    '/discovery/?view=matches',
  );
});

test('a private result only publishes on request and failed publishing can be retried', async ({
  page,
}) => {
  const state = await fixture(page, 'ENFP', false);
  await page.goto('/personality/');
  await expect(page.locator('#published-status')).toHaveText('Your result is saved privately.');
  await expect(page.locator('#mbti-comparison')).toBeHidden();
  expect(state.writes).toHaveLength(0);
  state.failPublish = true;
  await page.getByRole('button', { name: 'Add to my profile' }).click();
  await expect(page.locator('#notice')).toContainText('Unable to publish');
  expect(state.assessment.published).toBe(false);
  await page.getByRole('button', { name: 'Add to my profile' }).click();
  await expect(page.locator('#published-status')).toHaveText('Added to your profile');
  await expect(page.locator('#publish')).toBeHidden();
  await expect(page.locator('#mbti-comparison')).toBeVisible();
  expect(state.assessment.published).toBe(true);
  expect(state.writes.map((body) => body.action)).toEqual(['publish', 'publish']);
  expect(state.writes.map((body) => body.revision)).toEqual([1, 1]);
});

test('editing remains available and deletion requires confirmation with recovery on failure', async ({
  page,
}) => {
  const state = await fixture(page);
  await page.goto('/personality/');
  await page.getByRole('button', { name: 'Edit answers', exact: true }).click();
  await expect(page.locator('#page-count')).toHaveText('Page 1 of 20');
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(5);
  await page.locator('#back').click();
  await page.getByRole('button', { name: 'View saved result' }).click();
  await expect(page.locator('#delete')).toBeHidden();
  await page.locator('#assessment-options summary').click();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.locator('#delete').click();
  expect(state.writes).toHaveLength(0);
  state.failDelete = true;
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#delete').click();
  await expect(page.locator('#notice')).toContainText('temporarily unavailable');
  expect(state.assessment).not.toBeNull();
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#delete').click();
  await expect(page.locator('#invitation')).toBeVisible();
  await expect(page.locator('#result')).toBeHidden();
  expect(state.assessment).toBeNull();
});

test('fully and partly balanced scores use a neutral mascot and cannot publish an invented type', async ({
  page,
}) => {
  const state = await fixture(page, 'XXXX', false);
  for (const type of ['XXXX', 'INXJ']) {
    const answers = answersFor(type);
    state.assessment = { ...state.assessment, answers, result: calculateResult(answers) };
    await page.goto('/personality/');
    await expect(page.locator('#result-type')).toHaveText(type);
    await expect(page.locator('#result-group')).toHaveText('Balanced');
    await expect(page.locator('#mascot-image')).toBeVisible();
    await expect(page.locator('#mascot-image')).toHaveAttribute(
      'src',
      '/assets/luvora-curious.png',
    );
    await expect(page.locator('#publish')).toBeHidden();
    await expect(page.locator('#mbti-comparison')).toBeHidden();
    for (const meter of await page.locator('.dimension[data-balanced="true"] [role="meter"]').all())
      await expect(meter).toHaveAttribute('aria-valuenow', '50');
  }
});

test('missing mascot artwork falls back to neutral Luvora without blocking results', async ({
  page,
}) => {
  await fixture(page);
  await page.route('**/personality/mascots/mbti-atlas.png', (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.goto('/personality/');
  await expect(page.locator('#mascot-image')).toBeVisible();
  await expect(page.locator('#mascot-image')).toHaveAttribute('src', '/assets/luvora-curious.png');
  await expect(page.locator('#mascot-image')).not.toHaveClass(/mascot-atlas/);
  await expect(page.locator('#result-type')).toHaveText('INTJ');
  await expect(page.locator('#continue-matches')).toBeVisible();
});
