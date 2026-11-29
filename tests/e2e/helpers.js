import { expect } from '@playwright/test';

export const api = '/api/onboarding';
export const alex = '00000000-0000-4000-8000-000000000001';
export const jamie = '00000000-0000-4000-8000-000000000002';
export const card = (page, name) => page.locator('#suggestions article').filter({ has: page.getByRole('heading', { name, exact: true }) });
export async function openProfile(page, name = 'Alex') {
  await page.goto('/onboarding.html');
  await page.getByLabel('Demo persona').selectOption({ label: name });
  await page.getByRole('button', { name: 'Open profile' }).click();
  await expect(page.getByRole('heading', { name: 'In your own words' })).toBeVisible();
}
export async function analyze(page, text, section = 'About yourself') {
  await page.getByLabel(section, { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Analyze ' + section, exact: true }).click();
}
export async function profile(page) {
  const response = await page.request.get(api + '/state');
  expect(response.status()).toBe(200);
  return response.json();
}
export async function writePreference(page, key, role, value) {
  const result = await page.request.put(api + '/preferences', { data: { featureKey: key, role, value, strength: 'ordinary' } });
  expect(result.status()).toBe(200);
}
