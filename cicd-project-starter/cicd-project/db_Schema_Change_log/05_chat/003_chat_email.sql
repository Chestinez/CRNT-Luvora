BEGIN;

CREATE TABLE public.chat_email_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL
);

ALTER TABLE public.chat_email_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_email_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT (user_id, enabled), UPDATE (enabled)
  ON public.chat_email_preferences TO authenticated;
CREATE POLICY own_chat_email_preferences ON public.chat_email_preferences TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

CREATE TABLE public.chat_email_outbox (
  message_id uuid PRIMARY KEY REFERENCES public.messages(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  outcome text CHECK (outcome IN ('sent', 'skipped', 'failed')),
  UNIQUE (recipient_id, window_start)
);

CREATE INDEX chat_email_outbox_ready ON public.chat_email_outbox(available_at)
  WHERE outcome IS NULL;
CREATE INDEX chat_email_outbox_expiration ON public.chat_email_outbox(queued_at);
ALTER TABLE public.chat_email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_email_outbox FROM PUBLIC, anon, authenticated, service_role;

-- This owner-only view reads the current Auth email for the other conversation member.
CREATE VIEW public.chat_email_eligible_recipients AS
SELECT m.id AS message_id, receiver.id AS recipient_id, account.email
FROM public.messages m
JOIN public.conversations c ON c.id = m.conversation_id
JOIN public.relationships r ON r.id = c.relationship_id
JOIN public.users sender ON sender.id = m.sender_id AND sender.account_status = 'active'
JOIN public.users receiver
  ON receiver.id = CASE WHEN r.user_low = m.sender_id THEN r.user_high ELSE r.user_low END
  AND receiver.account_status = 'active'
JOIN public.conversation_members member
  ON member.conversation_id = c.id AND member.user_id = receiver.id
JOIN auth.users account ON account.id = receiver.id
LEFT JOIN public.chat_email_preferences pref ON pref.user_id = receiver.id
WHERE m.sender_id IN (r.user_low, r.user_high)
  AND m.deleted_at IS NULL
  AND r.status = 'active'
  AND account.email_confirmed_at IS NOT NULL
  AND nullif(btrim(account.email), '') IS NOT NULL
  AND coalesce(pref.enabled, true)
  AND NOT public.is_blocked_either_way(r.user_low, r.user_high)
  AND NOT EXISTS (
    SELECT 1 FROM public.message_reads seen
    WHERE seen.message_id = m.id AND seen.user_id = receiver.id
  );

REVOKE ALL ON public.chat_email_eligible_recipients FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.queue_chat_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.chat_email_outbox(message_id, recipient_id, window_start)
  SELECT recipient.message_id, recipient.recipient_id,
    pg_catalog.date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00:00+00')
  FROM public.chat_email_eligible_recipients recipient
  WHERE recipient.message_id = NEW.id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_chat_email() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER queue_chat_email AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.queue_chat_email();

CREATE FUNCTION public.claim_chat_emails()
RETURNS TABLE(message_id uuid, attempts integer, email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.chat_email_outbox WHERE queued_at < now() - interval '7 days';
  UPDATE public.chat_email_outbox job SET outcome = 'failed'
  WHERE job.outcome IS NULL AND job.available_at <= now()
    AND (job.attempts >= 6 OR job.queued_at <= now() - interval '6 hours');

  RETURN QUERY
  WITH ready AS (
    SELECT job.message_id
      FROM public.chat_email_outbox job
      WHERE job.outcome IS NULL AND job.available_at <= now()
      ORDER BY job.available_at, job.message_id
      LIMIT 5 FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.chat_email_outbox job
      SET attempts = job.attempts + 1, available_at = now() + interval '2 minutes'
      FROM ready WHERE ready.message_id = job.message_id
      RETURNING job.message_id, job.attempts, job.recipient_id
  )
  SELECT claimed.message_id, claimed.attempts, recipient.email
  FROM claimed LEFT JOIN public.chat_email_eligible_recipients recipient
    USING (message_id, recipient_id);
END;
$$;

CREATE FUNCTION public.finish_chat_email(p_message_id uuid, p_attempt integer, p_result text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.chat_email_outbox job
  SET outcome = CASE WHEN p_result = 'retry' AND job.attempts < 6 THEN NULL
                     WHEN p_result = 'retry' THEN 'failed' ELSE p_result END,
      available_at = now() + interval '1 minute' * power(2, job.attempts - 1)
  WHERE job.message_id = p_message_id
    AND job.attempts = p_attempt AND job.outcome IS NULL
    AND p_result IN ('sent', 'skipped', 'failed', 'retry');
$$;

REVOKE ALL ON FUNCTION public.claim_chat_emails(),
  public.finish_chat_email(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_chat_emails(),
  public.finish_chat_email(uuid, integer, text) TO service_role;

COMMIT;
