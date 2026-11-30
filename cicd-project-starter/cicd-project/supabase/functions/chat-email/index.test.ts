import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRequest } from './handler.ts';

const settings: Record<string, string> = {
  CHAT_EMAIL_WORKER_SECRET: 'a'.repeat(40),
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'local-test-service-key',
  RESEND_API_KEY: 'local-test-provider-key',
  CHAT_EMAIL_FROM: 'Luvora <messages@example.test>',
  CHAT_EMAIL_APP_ORIGIN: 'https://luvora.example.test',
};
const env = (key: string) => settings[key];
const invoke = (secret: string) =>
  new Request('https://test.supabase.co/functions/v1/chat-email', {
    method: 'POST',
    headers: { 'x-chat-email-secret': secret },
    body: JSON.stringify({ to: 'ignored@example.test' }),
  });

test('rejects unauthenticated invocations before claiming or sending', async () => {
  const response = await handleRequest(invoke('wrong-secret'), env, async () => {
    assert.fail('Unauthorized request reached the queue or provider');
  });
  assert.equal(response.status, 401);
});

test('only sends to the claimed recipients and records accepted, skipped, and retry outcomes', async () => {
  const finished: Record<string, unknown>[] = [];
  const deliveries: { url: string; key: string | null; body: Record<string, unknown> }[] = [];
  const response = await handleRequest(
    invoke(settings.CHAT_EMAIL_WORKER_SECRET),
    env,
    async (url, options) => {
      const path = new URL(String(url)).pathname;
      const body = JSON.parse(String(options?.body));
      if (path.endsWith('/claim_chat_emails')) {
        return Response.json([
          { message_id: 'deliver', attempts: 1, email: 'recipient@example.test' },
          { message_id: 'no-longer-eligible', attempts: 1, email: null },
          { message_id: 'retry', attempts: 2, email: 'retry@example.test' },
        ]);
      }
      if (path.endsWith('/finish_chat_email')) {
        finished.push(body);
        return new Response(null, { status: 204 });
      }
      deliveries.push({
        url: String(url),
        key: new Headers(options?.headers).get('idempotency-key'),
        body,
      });
      return new Response(null, { status: body.to[0] === 'recipient@example.test' ? 200 : 429 });
    },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: 1, skipped: 1, failed: 0, retry: 1 });
  assert.deepEqual(finished, [
    { p_message_id: 'deliver', p_attempt: 1, p_result: 'sent' },
    { p_message_id: 'no-longer-eligible', p_attempt: 1, p_result: 'skipped' },
    { p_message_id: 'retry', p_attempt: 2, p_result: 'retry' },
  ]);
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0].url, 'https://api.resend.com/emails');
  assert.equal(deliveries[0].key, 'luvora-chat/deliver');
  assert.equal(deliveries[1].key, 'luvora-chat/retry');
  assert.deepEqual(deliveries[0].body.to, ['recipient@example.test']);
  assert.equal(deliveries[0].body.subject, 'You have new messages on Luvora');
  assert.equal(
    deliveries[0].body.text,
    'Open Messages to read your new chats: https://luvora.example.test/chat/\n\n' +
      'Manage chat emails in Settings: https://luvora.example.test/auth/settings.html',
  );
});
