import { test, expect } from '@playwright/test';
import { api, card, openProfile, analyze, profile } from './helpers.js';

test('real Qwen suggestion can be corrected and stored with real BGE and E5 vectors', async ({ page, request }, info) => {
  await openProfile(page);
  await page.getByLabel('Analysis method').selectOption('qwen');
  await analyze(page, 'I love hiking after work.');
  // This write must complete while the inference job is running, even on cold start.
  await expect(page.getByText('Analyzing locally. You can continue.')).toBeVisible();
  const before = Date.now();
  const saved = await page.request.put(api + '/descriptions/expectations',
    { data: { text: 'I value communicating openly.', revision: null }, timeout: 5000 });
  expect(saved.status()).toBe(200);
  expect(Date.now() - before).toBeLessThan(5000);
  const hiking = card(page, 'Hiking');
  await expect(hiking).toContainText('Qwen2.5-0.5B-Instruct');
  await hiking.getByRole('button', { name: 'Edit', exact: true }).click();
  await hiking.getByLabel('Corrected value').selectOption('yes');
  await hiking.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.locator('#confirmed')).toContainText('self · yes');
  await page.reload();
  expect((await profile(page)).confirmed.find(row => row.feature_key === 'hiking').value).toBe('yes');
  const vectors = await (await request.get('/__fixture/vector-count')).json();
  expect(vectors).toHaveLength(2);
  expect(vectors.every(row => row.count === 1)).toBe(true);
  expect((await page.request.get(api + '/preview?model=e5')).status()).toBe(200);
  await info.attach('http-timings', { body: await (await request.get('/__fixture/timings')).text(), contentType: 'application/json' });
});
