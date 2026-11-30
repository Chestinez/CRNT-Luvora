const { test, expect } = require('@playwright/test');

function notification(id, kind = 'message') {
  return {
    id,
    kind,
    entity_id: 'test-conversation',
    sender_name: 'Private sender',
    message_preview: 'Private message',
    created_at: '2026-11-30T00:00:00Z',
    read_at: null,
  };
}

async function installFixtures(context, rows) {
  await context.addInitScript(() => {
    const state = { background: false, permissionRequests: 0, alerts: [], click: null };
    window.notificationTest = state;
    Object.defineProperty(document, 'hidden', { get: () => state.background });
    document.hasFocus = () => !state.background;
    window.Notification = class {
      static get permission() {
        return localStorage.getItem('test-permission') || 'default';
      }
      static async requestPermission() {
        state.permissionRequests += 1;
        localStorage.setItem('test-permission', 'granted');
        return 'granted';
      }
      constructor(title, options) {
        state.alerts.push({ title, ...options });
        state.click = () => this.onclick(new Event('click'));
      }
      close() {}
    };
  });
  await context.route('**/socket.io/socket.io.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.io = () => ({
        on: (name, callback) => window.addEventListener('socket-test:' + name, callback)
      });`,
    }),
  );
  await context.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/notifications')
      return route.fulfill({ json: { notifications: rows, unread: rows.length } });
    if (pathname === '/api/chat')
      return route.fulfill({ json: { viewer_id: 'test-viewer', conversations: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
}

const desktopAlerts = (page) => page.evaluate(() => window.notificationTest.alerts);
const setBackground = (page) =>
  page.evaluate(() => {
    window.notificationTest.background = true;
  });

async function refreshNotifications(page, count) {
  await page.evaluate(() => window.dispatchEvent(new Event('socket-test:chat:changed')));
  await expect(
    page.getByRole('button', { name: `Notifications, ${count} unread`, exact: true }),
  ).toBeVisible();
}

test('desktop alerts require opt-in and show generic text for fresh background chat messages', async ({
  page,
  context,
}) => {
  const rows = [notification('older-message')];
  await installFixtures(context, rows);
  await page.goto('/discovery/');
  const bell = page.getByRole('button', { name: 'Notifications, 1 unread', exact: true });
  await bell.click();
  expect(await page.evaluate(() => window.notificationTest.permissionRequests)).toBe(0);
  await page.getByRole('button', { name: 'Enable desktop notifications' }).click();
  await expect(page.getByRole('button', { name: 'Disable desktop notifications' })).toBeVisible();
  expect(await page.evaluate(() => window.notificationTest.permissionRequests)).toBe(1);
  expect(await desktopAlerts(page)).toEqual([]);

  rows.unshift(notification('foreground-message'));
  await refreshNotifications(page, 2);
  expect(await desktopAlerts(page)).toEqual([]);

  await setBackground(page);
  rows.unshift(notification('connection-request', 'connection_request'));
  await refreshNotifications(page, 3);
  expect(await desktopAlerts(page)).toEqual([]);

  rows.unshift(notification('background-message'));
  await refreshNotifications(page, 4);
  await expect
    .poll(() => desktopAlerts(page))
    .toEqual([
      {
        title: 'You have new messages on Luvora',
        body: 'Open Messages to read your chats.',
        tag: 'luvora-new-messages',
      },
    ]);
  await page.evaluate(() => window.notificationTest.click());
  await expect(page).toHaveURL(/\/chat\/$/);
});

test('two tabs share the preference and display one desktop alert per message', async ({
  page,
  context,
}) => {
  const rows = [];
  await installFixtures(context, rows);
  const secondTab = await context.newPage();
  await Promise.all([page.goto('/discovery/'), secondTab.goto('/discovery/')]);
  for (const tab of [page, secondTab]) {
    await tab.getByRole('button', { name: 'Notifications, 0 unread', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Enable desktop notifications' }).click();
  for (const tab of [page, secondTab]) {
    await expect(tab.getByRole('button', { name: 'Disable desktop notifications' })).toBeVisible();
    await setBackground(tab);
  }

  rows.unshift(notification('shared-message'));
  await Promise.all([refreshNotifications(page, 1), refreshNotifications(secondTab, 1)]);
  const alertCount = async () =>
    (await desktopAlerts(page)).length + (await desktopAlerts(secondTab)).length;
  await expect.poll(alertCount).toBe(1);
  await page.evaluate(() => navigator.locks.request('luvora.desktopNotificationIds', () => {}));
  expect(await alertCount()).toBe(1);

  await secondTab.getByRole('button', { name: 'Disable desktop notifications' }).click();
  await expect(page.getByRole('button', { name: 'Enable desktop notifications' })).toBeVisible();
  rows.unshift(notification('muted-message'));
  await Promise.all([refreshNotifications(page, 2), refreshNotifications(secondTab, 2)]);
  expect(await alertCount()).toBe(1);
});
