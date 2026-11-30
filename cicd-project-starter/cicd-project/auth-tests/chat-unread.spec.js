const { test, expect } = require('@playwright/test');

test('opening a focused chat clears its badge and matching notification items', async ({
  page,
}) => {
  const [viewer, maya, ethan, mayaChat, ethanChat, firstMessage, secondMessage] = Array.from(
    { length: 7 },
    (_, index) => `00000000-0000-4000-8000-00000000000${index}`,
  );
  const mayaMessages = [
    {
      id: firstMessage,
      sender_id: maya,
      body: 'First message',
      created_at: '2026-11-30T11:00:00Z',
    },
    {
      id: secondMessage,
      sender_id: maya,
      body: 'Latest message',
      created_at: '2026-11-30T11:01:00Z',
    },
  ];
  const chat = (id, name, unread_count) => ({
    id,
    name,
    unread_count,
    status: 'active',
    can_send: true,
  });
  const mayaConversation = chat(mayaChat, 'Maya', 2);
  const ethanConversation = chat(ethanChat, 'Ethan', 1);
  const notifications = [
    ...mayaMessages.map((message) => ({
      id: message.id,
      entity_id: mayaChat,
      kind: 'message',
      created_at: message.created_at,
      message_preview: message.body,
    })),
    { id: ethan, kind: 'connection_request', created_at: '2026-11-30T11:01:00Z' },
  ];
  const markRequests = [];
  await page.addInitScript(() => {
    window.chatTestFocused = false;
    document.hasFocus = () => window.chatTestFocused;
  });
  await page.route('**/socket.io/socket.io.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'window.io = () => ({ on() {} });',
    }),
  );
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/chat')
      return route.fulfill({
        json: { viewer_id: viewer, conversations: [mayaConversation, ethanConversation] },
      });
    if (pathname === `/api/chat/${mayaChat}/messages`)
      return route.fulfill({
        json: { conversation: mayaConversation, messages: mayaMessages, next_cursor: null },
      });
    if (pathname === `/api/chat/${mayaChat}/read`) {
      markRequests.push(route.request().postDataJSON());
      mayaConversation.unread_count = 0;
      for (const alert of notifications) {
        if (alert.entity_id === mayaChat) alert.read_at = '2026-11-30T11:04:00Z';
      }
      return route.fulfill({ json: { changed: true } });
    }
    if (pathname === '/api/notifications')
      return route.fulfill({
        json: { notifications, unread: notifications.filter((alert) => !alert.read_at).length },
      });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/chat/');
  const mayaBadge = page.getByRole('button', { name: 'Maya, 2 unread messages' });
  const ethanBadge = page.getByRole('button', { name: 'Ethan, 1 unread message' });
  await expect(mayaBadge.locator('.conversation-unread')).toHaveText('2');
  await expect(ethanBadge.locator('.conversation-unread')).toHaveText('1');
  await expect(page.getByRole('button', { name: 'Notifications, 3 unread' })).toBeVisible();
  await mayaBadge.click();
  await expect(page.locator('#messages')).toContainText('Latest message');
  await expect(mayaBadge).toBeVisible();
  expect(markRequests).toEqual([]);

  await page.evaluate(() => {
    window.chatTestFocused = true;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(mayaBadge).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Notifications, 1 unread' })).toBeVisible();
  await expect(ethanBadge).toBeVisible();
  expect(markRequests).toEqual([{ through_id: secondMessage }]);
});
