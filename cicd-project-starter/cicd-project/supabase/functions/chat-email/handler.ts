import { timingSafeEqual } from 'node:crypto';

type ChatEmail = { message_id: string; attempts: number; email: string | null };
type Result = 'sent' | 'skipped' | 'failed' | 'retry';
type Env = (name: string) => string | undefined;

function authenticated(request: Request, secret: string) {
  const encoder = new TextEncoder();
  const supplied = encoder.encode(request.headers.get('x-chat-email-secret') ?? '');
  const expected = encoder.encode(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function handleRequest(request: Request, env: Env, send = fetch) {
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const secret = env('CHAT_EMAIL_WORKER_SECRET');
  if (!secret || secret.length < 32) return new Response(null, { status: 503 });
  if (!authenticated(request, secret)) return new Response(null, { status: 401 });

  const projectUrl = env('SUPABASE_URL');
  const secretKeys: Record<string, string> = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}');
  const serviceKey = secretKeys.default || env('SUPABASE_SERVICE_ROLE_KEY');
  const resendKey = env('RESEND_API_KEY');
  const from = env('CHAT_EMAIL_FROM');
  const origin = env('CHAT_EMAIL_APP_ORIGIN');
  const app = URL.parse(origin ?? '');
  if (
    !projectUrl ||
    !serviceKey ||
    !resendKey ||
    !from ||
    !app ||
    app.protocol !== 'https:' ||
    (origin !== app.origin && origin !== app.origin + '/')
  ) {
    console.error('Chat email configuration is incomplete.');
    return new Response(null, { status: 503 });
  }

  const rpc = async (name: string, body: Record<string, unknown>) => {
    const response = await send(new URL(`/rest/v1/rpc/${name}`, projectUrl), {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        ...(!secretKeys.default && { Authorization: `Bearer ${serviceKey}` }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('Chat email queue request failed.');
    return response;
  };

  const deliver = async ({ message_id, email }: ChatEmail): Promise<Result> => {
    if (!email) return 'skipped';
    try {
      const response = await send('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `luvora-chat/${message_id}`,
        },
        body: JSON.stringify({
          from,
          to: [email],
          subject: 'You have a new message on Luvora',
          text: `Someone sent you a message on Luvora.\n\nOpen Messages: ${app.origin}/chat/\n\nManage chat emails in Settings: ${app.origin}/auth/settings.html`,
        }),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (response.ok) return 'sent';
      console.warn('Chat email provider returned status', response.status);
      if ([408, 409, 429].includes(response.status) || response.status >= 500) return 'retry';
      return 'failed';
    } catch {
      return 'retry';
    }
  };

  const counts = { sent: 0, skipped: 0, failed: 0, retry: 0 };
  try {
    const response = await rpc('claim_chat_emails', {});
    const jobs: ChatEmail[] = await response.json();
    for (const job of jobs) {
      const result = await deliver(job);
      await rpc('finish_chat_email', {
        p_message_id: job.message_id,
        p_attempt: job.attempts,
        p_result: result,
      });
      counts[result]++;
    }
    return Response.json(counts);
  } catch {
    console.error('Could not process the chat email queue.');
    return new Response(null, { status: 502 });
  }
}
