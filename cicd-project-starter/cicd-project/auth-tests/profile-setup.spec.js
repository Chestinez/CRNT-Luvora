const { test, expect } = require('@playwright/test');
const sharp = require('sharp');

let photo;
test.beforeAll(async () => {
  photo = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'pink' } })
    .png()
    .toBuffer();
});

async function fixture(page, { saved = false, failUpload = false, custom = false } = {}) {
  let profile = {
    display_name: 'Alex',
    birthday: '2000-06-15',
    gender: custom ? 'Agender' : 'man',
    pronouns: 'He/him',
    bio: 'Coffee and long walks.',
    revision: 'v1',
    age: 26,
    zodiac_sign: 'Gemini',
    latest_birthday: '2008-11-30',
    today: '2026-11-30',
    has_primary_photo: saved,
    interests: ['coffee'],
    interest_catalog: [
      { slug: 'coffee', label: 'Coffee' },
      { slug: 'music', label: 'Music' },
    ],
  };
  const state = { patches: [], uploads: 0 };
  await page.route('**/fixture-photo.png', (route) =>
    route.fulfill({ contentType: 'image/png', body: photo }),
  );
  await page.route('**/api/profile-setup/me', (route) => route.fulfill({ json: { profile } }));
  await page.route('**/api/profile-setup/me/basics', (route) => {
    const input = route.request().postDataJSON();
    state.patches.push(input);
    expect(input.revision).toBe(profile.revision);
    profile = { ...profile, ...input, revision: 'v' + (state.patches.length + 1) };
    return route.fulfill({ json: { profile } });
  });
  await page.route('**/api/profile-setup/me/photos/primary', (route) => {
    if (route.request().method() === 'POST') {
      state.uploads += 1;
      expect(route.request().headers()['content-type']).toBe('image/png');
      expect(route.request().postDataBuffer()).toEqual(photo);
      if (failUpload && state.uploads === 1)
        return route.fulfill({
          status: 502,
          json: { error: 'Storage is temporarily unavailable.' },
        });
      saved = true;
      return route.fulfill({ status: 201, json: { saved: true } });
    }
    return route.fulfill({ json: { photo: saved ? { url: '/fixture-photo.png' } : null } });
  });
  for (const url of ['**/compatibility/', '**/my-profile/'])
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Next page</h1>' }),
    );
  return state;
}
async function choosePhoto(page) {
  await page
    .locator('#photo-file')
    .setInputFiles({ name: 'profile.png', mimeType: 'image/png', buffer: photo });
  await expect(page.locator('#primary-photo')).toBeVisible();
}

test('saves photo and details together and continues to compatibility', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/profile-setup/');
  await expect(page.locator('#section-label')).toHaveText('About you');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.locator('#photo-error')).toContainText('Add a profile photo');
  expect(state.patches).toHaveLength(0);
  await choosePhoto(page);
  await page.getByLabel('Music', { exact: true }).check();
  await expect(page.locator('#preview-interests')).toContainText('Music');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/compatibility\/$/);
  expect(state.patches).toHaveLength(1);
  expect(state.patches[0].interests).toEqual(['coffee', 'music']);
  expect(state.uploads).toBe(1);
});

test('failed photo upload retains edits and retries with the saved revision', async ({ page }) => {
  const state = await fixture(page, { failUpload: true });
  await page.goto('/profile-setup/');
  await choosePhoto(page);
  await page.getByLabel('Display name', { exact: true }).fill('Alexandra');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.locator('#error')).toContainText('Your details are saved.');
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Alexandra');
  expect(await page.locator('#photo-file').evaluate((input) => input.files[0]?.name)).toBe(
    'profile.png',
  );
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/compatibility\/$/);
  expect(state.uploads).toBe(2);
  expect(state.patches.map((item) => item.revision)).toEqual(['v1', 'v2']);
});

test('edit mode loads a saved photo, preserves custom gender and replaces the photo', async ({
  page,
}) => {
  const state = await fixture(page, { saved: true, custom: true });
  await page.goto('/profile-setup/?mode=edit');
  await expect(page.getByRole('radio', { name: 'Self-describe', exact: true })).toBeChecked();
  await expect(page.getByLabel('Your gender, in your words')).toHaveValue('Agender');
  await expect(page.getByRole('button', { name: 'Change photo', exact: true })).toBeVisible();
  await choosePhoto(page);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page).toHaveURL(/my-profile\/$/);
  expect(state.uploads).toBe(1);
  expect(state.patches[0].gender).toBe('Agender');
});

test('invalid photo selection and stale edits leave the form recoverable', async ({ page }) => {
  await fixture(page);
  await page.goto('/profile-setup/');
  await page
    .locator('#photo-file')
    .setInputFiles({ name: 'file.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
  await expect(page.locator('#photo-error')).toContainText('JPEG, PNG or WebP');
  await choosePhoto(page);
  await page.route('**/api/profile-setup/me/basics', (route) =>
    route.fulfill({ status: 409, json: { error: 'Your profile changed in another tab.' } }),
  );
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.locator('#reload')).toBeVisible();
  await expect(page.locator('#save-basics')).toBeDisabled();
  await page.locator('#reload').click();
  await expect(page.locator('#save-basics')).toBeEnabled();
});
