const { test, expect } = require('@playwright/test');
const viewer = '11111111-1111-4111-8111-111111111111';
const activeId = '22222222-2222-4222-8222-222222222222';
const endedId = '33333333-3333-4333-8333-333333333333';
const notificationId = '44444444-4444-4444-8444-444444444444';

async function chatFixture(page) {
  const active = {
    id: activeId,
    name: 'Maya',
    status: 'active',
    can_send: true,
    last_message: 'Hello Alex',
  };
  const ended = {
    id: endedId,
    name: 'Ethan',
    status: 'ended',
    can_send: false,
    last_message: 'Take care',
  };
  const state = {
    sends: [],
    failNext: false,
    reads: [],
    messages: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        sender_id: endedId,
        body: 'Hello Alex',
        created_at: '2026-12-01T08:00:00Z',
      },
    ],
    notifications: [
      {
        id: notificationId,
        kind: 'message',
        entity_id: activeId,
        sender_name: 'Maya',
        message_preview: 'Hello Alex',
        read_at: null,
        created_at: '2026-12-01T08:00:00Z',
      },
    ],
  };
  await page.exposeFunction('__sendHarness', async (payload) => {
    state.sends.push(payload);
    if (state.failNext) {
      state.failNext = false;
      return { ok: false, error: 'Temporary send failure.' };
    }
    const message = {
      id: payload.id,
      sender_id: viewer,
      body: payload.body,
      created_at: '2026-12-01T08:01:00Z',
    };
    state.messages.push(message);
    return { ok: true, message };
  });
  await page.route('**/socket.io/socket.io.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
    window.io = () => {
      const listeners = {};
      const socket = { connected: true,
        on(event, callback) { (listeners[event] ||= []).push(callback); return socket; },
        timeout() { return socket; },
        emitWithAck(event, payload) { return window.__sendHarness(payload); },
        fire(event) { for (const callback of listeners[event] || []) callback(); }
      };
      window.__testSocket = socket;
      return socket;
    };
  `,
    }),
  );
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/chat')
      return route.fulfill({ json: { viewer_id: viewer, conversations: [active, ended] } });
    if (url.pathname.endsWith('/photo')) return route.fulfill({ status: 404 });
    if (url.pathname === `/api/chat/${activeId}/messages`)
      return route.fulfill({
        json: { conversation: active, messages: state.messages, next_cursor: null },
      });
    if (url.pathname === `/api/chat/${endedId}/messages`)
      return route.fulfill({ json: { conversation: ended, messages: [], next_cursor: null } });
    if (url.pathname === '/api/notifications/read') {
      const { ids } = request.postDataJSON();
      state.reads.push(ids);
      state.notifications.forEach((row) => {
        if (ids.includes(row.id)) row.read_at = '2026-12-01T09:00:00Z';
      });
      return route.fulfill({ status: 204 });
    }
    if (url.pathname === '/api/notifications')
      return route.fulfill({
        json: {
          notifications: state.notifications,
          unread: state.notifications.filter((row) => !row.read_at).length,
        },
      });
    return route.fulfill({ status: 404, json: { error: 'Unexpected test API.' } });
  });
  return state;
}

test('chat sends, retries with the same message ID and refreshes incoming messages', async ({
  page,
}) => {
  const state = await chatFixture(page);
  await page.goto(`/chat/?conversation=${activeId}`);
  await expect(page.locator('#name')).toHaveText('Maya');
  await expect(page.locator('#messages')).toContainText('Hello Alex');
  await page.locator('#body').fill('My local test reply');
  state.failNext = true;
  await page.locator('#send').click();
  await expect(page.locator('#body')).toHaveValue('My local test reply');
  await expect(page.locator('#send')).toBeEnabled();
  await page.locator('#send').click();
  await expect(page.locator('#body')).toHaveValue('');
  await expect(page.locator('.message.mine p')).toHaveText('My local test reply');
  expect(state.sends).toHaveLength(2);
  expect(state.sends[0].id).toBe(state.sends[1].id);
  state.messages.push({
    id: '66666666-6666-4666-8666-666666666666',
    sender_id: endedId,
    body: 'A fresh reply',
    created_at: '2026-12-01T08:02:00Z',
  });
  await page.evaluate(() => window.__testSocket.fire('chat:changed'));
  await expect(page.locator('#messages')).toContainText('A fresh reply');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('ended chats stay read-only and notifications can be marked as read', async ({ page }) => {
  const state = await chatFixture(page);
  await page.goto('/chat/');
  await page.getByRole('button', { name: /Ethan/ }).click();
  await expect(page.locator('#name')).toHaveText('Ethan');
  await expect(page.locator('#composer')).toBeHidden();
  await expect(page.locator('#body')).toBeDisabled();
  await page.getByRole('button', { name: 'Notifications, 1 unread' }).click();
  await expect(page.locator('#notification-panel')).toContainText('Maya: Hello Alex');
  await page.getByRole('button', { name: 'Mark shown as read' }).click();
  await expect(page.getByRole('button', { name: 'Notifications, 0 unread' })).toBeVisible();
  expect(state.reads).toEqual([[notificationId]]);
  expect(state.sends).toHaveLength(0);
});

async function settingsFixture(page) {
  const state = { enabled: true, writes: [], fail: false };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me')
      return route.fulfill({
        json: {
          user: { id: viewer, displayName: 'Alex', email: 'alex@example.test' },
          enabled: true,
          mfaRequired: false,
          aal: 'aal2',
        },
      });
    if (path === '/api/profile-setup/me')
      return route.fulfill({ json: { profile: { onboarding_complete: true } } });
    if (path === '/api/auth/chat-email') {
      if (request.method() === 'POST') {
        state.writes.push(request.postDataJSON());
        if (state.fail) {
          state.fail = false;
          return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable.' } });
        }
        state.enabled = request.postDataJSON().enabled;
      }
      return route.fulfill({ json: { enabled: state.enabled } });
    }
    const responses = {
      '/api/auth/profile': { displayName: 'Alex' },
      '/api/auth/privacy': { discoverable: true, onboardingComplete: true },
      '/api/auth/preferences': { min_age: 18, max_age: 40, hard_age: false },
      '/api/discovery/profiles/learning': { enabled: true },
    };
    return route.fulfill({ json: responses[path] || {} });
  });
  return state;
}

test('settings opens for a verified member and saves or reloads chat email preferences', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const state = await settingsFixture(page);
  await page.goto('/auth/settings.html');
  await expect(page.locator('#account-details')).toBeVisible({ timeout: 5000 });
  expect(errors).toEqual([]);
  await page.getByLabel('Email me about new messages').uncheck();
  await page.getByRole('button', { name: 'Save notification settings', exact: true }).click();
  await expect(page.locator('#chat-email-status')).toHaveText('Notification settings saved.');
  expect(state.writes).toEqual([{ enabled: false }]);
  state.fail = true;
  await page.getByLabel('Email me about new messages').check();
  await page.getByRole('button', { name: 'Save notification settings', exact: true }).click();
  await expect(page.locator('#chat-email-status')).toHaveText('Temporarily unavailable.');
  await page.getByRole('button', { name: 'Reload notification settings', exact: true }).click();
  await expect(page.getByLabel('Email me about new messages')).not.toBeChecked();
});

test('settings session failures can be retried and logout remains usable', async ({ page }) => {
  await settingsFixture(page);
  let unavailable = true;
  await page.route('**/api/auth/me', (route) =>
    route.fulfill(
      unavailable
        ? { status: 503, json: { error: 'Session lookup is temporarily unavailable.' } }
        : {
            json: {
              user: { id: viewer, displayName: 'Alex', email: 'alex@example.test' },
              enabled: true,
              mfaRequired: false,
              aal: 'aal2',
            },
          },
    ),
  );
  await page.route('**/api/auth/logout', (route) => route.fulfill({ status: 204 }));
  await page.goto('/auth/settings.html');
  await expect(page.locator('#account-details')).toBeHidden();
  await expect(page.locator('#account-retry')).toBeVisible();
  unavailable = false;
  await page.locator('#account-retry').click();
  await expect(page.locator('#account-details')).toBeVisible();
  await expect(page).toHaveURL(/auth\/settings\.html$/);
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page).toHaveURL(/auth\/login\.html$/);
});
