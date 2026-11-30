# Chat

## Setup

1. Apply `db_Schema_Change_log/05_chat/001_chat.sql` in the Supabase SQL editor after migration 04. This preserves existing messages and backfills conversations for older relationships.
2. Run `npm install` to install Socket.IO, then start the existing local demo with `npm run demo`. Open two demo accounts on their respective localhost ports (see `luvora-demo-runner.md`).
3. Accept a connection in Discovery. Use the **Messages** link or open `/chat/` on each account's port.
4. Send messages in both directions. The other account updates immediately through Socket.IO events.
5. End the connection from Connections. Both participants retain the inbox entry and paginated history; sending is disabled and the database rejects new sends.
6. Reconnecting the same pair reuses their existing conversation and history.

## Team integration

The `/api/chat` endpoints use the existing `req.user.id` contract and `withViewer` transaction helper. The app applies the current Supabase session and same-origin middleware to these routes. Socket.IO uses the same verified session middleware during the WebSocket upgrade; setting `req.user` only inside Express would not authenticate a socket. Never trust a socket handshake user ID. The demo runner supplies fixed local identities for development only. Never accept a viewer ID from a query parameter or browser storage as authentication.

- `GET /api/chat`: inbox, including active and ended connections.
- `GET /api/chat/:id/messages`: latest 50 messages, chronological order, conversation state and `next_cursor`.
- `GET /api/chat/:id/messages?before=<message UUID>`: previous page.
- `POST /api/chat/:id/messages`: `{ "id": "client-generated UUID", "body": "message text" }`. Reuse the ID when retrying the same send.

Existing RLS enforces membership and blocks. Blocking either member continues to hide the conversation under the existing project policy. Unmatching alone does not hide history. Account/relationship deletion still follows the existing database cascade rules.

The migration routes authenticated message inserts through `send_chat_message` so sending and unmatching take the same participant locks. Any other team's direct message insert must use this function too. No changes to matching behavior are required.

Messages use text-only rendering and parameterized SQL. Socket.IO is a runtime dependency; socket.io-client is a test dependency. Socket.IO uses WebSocket transport, with no periodic polling. History and inbox reads remain authenticated HTTP requests, triggered by socket change notifications, selection, tab visibility, and reconnection. Sending uses `chat:send` with a ten-second acknowledgement timeout and preserves the message ID for safe retries. No Supabase client keys are required. Keep Supabase credentials server-side.

## Verification

Run `npm run test:unit -- --runInBand` for the route regression tests. They mock the database and do not replace the two-account checks above. Apply and test the migration on a development database before production. No database credentials or remote database changes are needed for unit tests.

## Files and socket events

- src/models/chat/chat.model.js: SQL and database transactions.
- src/controllers/chat/chat.controller.js: HTTP handlers and shared send operation.
- src/controllers/chat/chat.socket.js: socket authentication, send handler, and notifications.
- src/routes/chat/chat.routes.js: HTTP route declarations.
- src/services/chat/chat.events.js: event bridge between the app and local demo servers.

Client sends `chat:send` with `{ conversation_id, id, body }`; server acknowledges `{ ok, message }` or `{ ok: false, error }`. The server broadcasts a content-free `chat:changed` signal after a committed send or a successful Discovery mutation. Pages reload their own permitted data through RLS, so the signal exposes no message content or conversation IDs. This simple notification bridge supports multiple demo ports in one Node process. Deployments with multiple Node processes need a shared event adapter/broker. Out-of-band database changes do not emit events through this bridge.

Restart the demo/server after installing the changes. The existing 05_chat migration is still required; no additional migration is needed for Socket.IO.

## Chat profile pictures

The chat list and conversation header show the other member's profile photo, with initials when the photo is missing or cannot load. Discovery currently renders initials; it does not yet download photos itself. This feature reuses the existing profile_photos table and private profile-photos storage bucket. It does not add a separate photo-upload flow.

To enable uploaded photos:

1. Apply db_Schema_Change_log/05_chat/002_chat_photos.sql in the Supabase SQL editor after 001_chat.sql.
2. Set SUPABASE_URL (your project HTTPS URL) and SUPABASE_SERVICE_ROLE_KEY (your server-only legacy service_role key) in .env.dev. Keep the key out of browser code, screenshots, and Git.
3. The profile owner uploads their photo to profile-photos and saves its user-prefixed storage_path in profile_photos through the team's profile feature. Chat prefers is_primary, then falls back to the first photo by sort_order.
4. Restart the app/demo. Without storage configuration, chat continues to work with initials.

GET /api/chat/:id/photo checks the signed-in viewer and uses a narrowly scoped database function to find only the other member's photo. Current and ended conversations may show photos while can_read_conversation allows access; blocking still denies access. The server proxies the image and sends Cache-Control: no-store; it never sends storage credentials or signed URLs to the browser. A missing photo or inaccessible conversation returns 404. JPEG, PNG and WebP up to 8 MiB are supported.

Photo-access unit tests mock storage; the browser smoke check verified avatars and missing-image fallback. Live storage and the new SQL migration still need testing against the team's development Supabase project.

## Email alerts for new messages

Chat emails use the current confirmed address in Supabase Auth and are enabled by
default. Members can turn them off in **Settings → Notifications**. Luvora queues
at most one alert per recipient per 15-minute window. The subject is
**You have new messages on Luvora**. Each email links to Messages and Settings
and omits message text and sender identity. Both WebSocket and HTTP sends
record in-app and email alerts when the message is saved.

### Enable delivery in Supabase

1. On the development project, apply the missing SQL files in the
   `chatUpgrade` section of `scripts/luvora-migrations.cjs`, in order. A database
   already running chat and chat photos can start with `05_chat/003_chat_email.sql`.
   Keep **Confirm email** enabled under Supabase Auth's email provider settings.
2. Verify the sender domain in Resend and create a sending API key. In the
   Supabase project's Edge Function Secrets, set `RESEND_API_KEY`,
   `CHAT_EMAIL_FROM` (for example, `Luvora <messages@your-verified-domain.example>`),
   `CHAT_EMAIL_APP_ORIGIN` (the public HTTPS origin of your Luvora app),
   and `CHAT_EMAIL_WORKER_SECRET` (a random secret with at least 32 characters).
   Supabase supplies `SUPABASE_URL` and the server-side project key automatically.
3. From the folder containing `package.json`, deploy the Edge Function with
   `supabase functions deploy chat-email --project-ref YOUR_PROJECT_REF`.
   The function authenticates requests using the worker secret.
4. Enable Supabase Cron (`pg_cron`) and `pg_net`. Create two Vault secrets,
   `chat_email_project_url` (your Supabase project URL) and `chat_email_worker_secret`
   (the same worker secret as in step 2). Run `supabase/schedule-chat-email.sql`
   in the SQL Editor to start processing queued alerts each minute.
5. With two confirmed development test accounts, send a message to the second
   account and check that its mailbox receives the alert and the link opens Messages
   after sign-in. Turn off chat emails on the second account and repeat in a new
   15-minute window to verify the setting. Use the Supabase Edge Function logs
   for worker errors and the Resend dashboard for delivery status.

Provider failures retry for up to six attempts and jobs expire after six hours.
The outbox keeps job status for seven days and stores no recipient addresses.
To pause delivery, run `SELECT cron.unschedule('luvora-chat-email');`.
Use your project's Edge Function and Vault secret settings to store credentials.

Run `npm run test:sql` on a disposable PostgreSQL instance with pgvector to test
queueing, opt-out, and database access. Run
`node --test supabase/functions/chat-email/index.test.ts` on Node 22.18+ to test
the worker with mocked sending. See [Supabase transactional email](https://supabase.com/docs/guides/functions/examples/send-emails)
and [scheduled Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions).

## In-app notifications

Open **Notifications** near the top of the Discovery sidebar or in the Chat
header. The unread count and toast update through the shared Socket.IO
connection. Notifications persist in PostgreSQL and link to Connections or to
the relevant conversation. Open an item or choose **Mark shown as read** to
clear its unread state across connected tabs.

Apply `db_Schema_Change_log/06_notifications/001_notifications.sql` on databases
that are missing it. It creates recipient-only access and triggers for new
messages, incoming requests, accepted matches, and ended connections. The
in-app panel works with the app and database once that migration is applied.

`GET /api/notifications` lists the signed-in member's notifications.
`PATCH /api/notifications/read` accepts a JSON `ids` array of 1–100 UUIDs. Both
routes use the app's existing session and same-origin checks. Chat previews show
up to 160 characters of a message that the member can still read under RLS.
Deleted messages and inaccessible conversations show status text.

### Unread chats

The Messages list shows the unread count for each conversation. Opening a
conversation in a focused tab marks incoming messages as read through the
newest message shown and clears the matching unread items in Notifications.
Other conversations, connection alerts, and messages that arrive after that
cutoff keep their unread state. Dismissing a notification from the panel
leaves the conversation's unread count separate until you open it.

The sender sees **Seen** under the latest message the other person has read.
The label updates while Chat is open. Read times stay in the database.

### Desktop notifications on Windows

Open **Notifications** in Discovery or Chat, click **Enable desktop notifications**,
and choose **Allow** in Edge or Chrome. Keep a Luvora tab open and connected.
Each new in-app notification gets its own Windows alert, including chat and
connection activity, even while Luvora is in focus. Chat alerts display the
sender and the same message preview as the in-app panel. Click an alert to
open the conversation or Connections.

Windows may show previews on the lock screen. To turn these alerts off, choose
**Disable desktop notifications** in the same panel. The setting is saved for
this browser and site. The browser needs permission and a secure origin
(HTTPS or a local loopback address for the demo).
