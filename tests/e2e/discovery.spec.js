import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { fixtureId } from '../../src/discovery/fixtures.js';
const root = '/api/discovery';
const event = (eventType, postId, eventId = randomUUID()) => ({ eventId, eventType, postId });
const select = (request, persona) => request.post(root + '/session', { data: { persona } });
const record = (request, data) => request.post(root + '/interactions', { data });
const state = async request => (await request.get(root + '/interests')).json();

test('cold feed, accessible responsive controls, exposure and persistent story save', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto('/discovery-lab.html');
  await expect(page.getByRole('status')).toHaveText('Ready');
  await expect(page.getByText('No learned feedback yet.')).toBeVisible();
  await expect(page.locator('article')).toHaveCount(10);
  await expect(page.locator('#measurements')).toContainText(/[4-8] topics/);
  expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390);
  const story = page.locator('article').filter({ hasText: /relationship story/ }).first();
  const title = await story.locator('h3').innerText();
  await story.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(story.getByRole('button', { name: 'Unsave' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('Ready');
  const card = page.locator('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await expect(card.getByRole('button', { name: 'Unsave' })).toBeVisible();
  await card.getByText('Why this appeared').click();
  await expect(card.getByText(/Scores compare ranking signals/)).toBeVisible();
  await expect.poll(async () => (await (await page.request.get('/__discovery/sql')).json()).events.IMPRESSION ?? 0).toBeGreaterThan(0);
});

test('idempotency, duplicate effective likes, negative feedback, undo, reset and isolation', async ({ request }) => {
  expect((await request.get(root + '/feed')).status()).toBe(401);
  await select(request, 'new');
  await request.post(root + '/interests/reset');
  const cooking = fixtureId(130), another = fixtureId(131);
  const initial = await (await request.get(root + '/feed?algorithm=P1&limit=30')).json();
  const like = event('LIKE', cooking);
  expect((await record(request, like)).status()).toBe(201);
  expect((await record(request, like)).status()).toBe(200);
  expect((await record(request, { ...like, postId: another })).status()).toBe(409);
  await record(request, event('LIKE', cooking));
  await record(request, event('LIKE', another));
  expect((await state(request)).topics.cooking.positive).toBe(2);
  const after = await (await request.get(root + '/feed?algorithm=P1&limit=30')).json();
  expect(after.items.find(item => item.id === another).components.affinity)
    .toBeGreaterThan(initial.items.find(item => item.id === another).components.affinity);
  await record(request, event('UNLIKE', cooking));
  expect((await state(request)).topics.cooking.positive).toBe(1);
  await record(request, event('NOT_INTERESTED', cooking));
  expect((await state(request)).topics.cooking.affinity).toBeLessThan(0);
  await select(request, 'outdoors');
  expect((await state(request)).topics.cooking).toBeUndefined();
  await select(request, 'new');
  expect((await state(request)).topics.cooking.affinity).toBeLessThan(0);
  await request.post(root + '/interests/reset');
  expect((await state(request)).topics).toEqual({});
  expect((await (await request.get('/__discovery/sql')).json()).preferences).toEqual({ preferred_age_min: 23, hard_age: true });
});

test('cursor isolation, authenticated impressions, private and blocked stories, stale vectors', async ({ request }) => {
  await select(request, 'new');
  const first = await (await request.get(root + '/feed?limit=3')).json();
  const target = first.items[0].id;
  const context = { requestId: first.requestId, position: first.items[0].position };
  expect((await record(request, { ...event('IMPRESSION', target), ...context, position: 999 })).status()).toBe(404);
  await record(request, { ...event('IMPRESSION', target), ...context });
  expect((await record(request, { ...event('IMPRESSION', target), ...context })).status()).toBe(200);
  const second = await (await request.get(root + '/feed?cursor=' + first.nextCursor + '&limit=3')).json();
  expect(second.items.some(item => first.items.some(other => item.id === other.id))).toBe(false);
  await select(request, 'gaming');
  expect((await request.get(root + '/feed?cursor=' + first.nextCursor)).status()).toBe(404);
  await select(request, 'new');
  for (const id of [fixtureId(600), fixtureId(601)]) {
    expect((await record(request, event('SAVE', id))).status()).toBe(404);
  }
  await record(request, event('HIDE', target));
  const feed = await (await request.get(root + '/feed?limit=30')).json();
  expect(feed.items.some(item => [target, fixtureId(600), fixtureId(601)].includes(item.id))).toBe(false);
  expect((await (await request.get('/__discovery/sql')).json()).nearest[0]).toEqual({ id: fixtureId(100), distance: 0 });
  await request.get('/__discovery/edit');
  expect((await (await request.get('/__discovery/sql')).json()).nearest).toEqual([]);
  await request.get('/__discovery/block');
  expect((await record(request, event('SAVE', fixtureId(100)))).status()).toBe(404);
});

test('settings fallback, malformed event and database outage return usable browser feedback', async ({ page }) => {
  await page.goto('/discovery-lab.html');
  await expect(page.getByRole('status')).toHaveText('Ready');
  await expect(page.locator('#measurements')).toContainText('using fallback');
  await page.getByLabel('Personalise content').uncheck();
  await expect(page.locator('#measurements')).toContainText('P0');
  expect((await record(page.request, { eventId: 'bad', eventType: 'LIKE' })).status()).toBe(400);
  await page.request.get('/__discovery/fail');
  try {
    await page.getByRole('button', { name: 'Refresh feed' }).click();
    await expect(page.getByRole('status')).toHaveText('Discovery storage is temporarily unavailable.');
  } finally { await page.request.get('/__discovery/recover'); }
  await page.getByRole('button', { name: 'Refresh feed' }).click();
  await expect(page.getByRole('status')).toHaveText('Ready');
});
