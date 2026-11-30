BEGIN;

DO $$
DECLARE
  sender uuid := gen_random_uuid();
  recipient uuid := gen_random_uuid();
  conversation uuid;
  first_message uuid := gen_random_uuid();
  next_message uuid := gen_random_uuid();
  no_email_message uuid := gen_random_uuid();
  skipped_message uuid := gen_random_uuid();
  job record;
BEGIN
  INSERT INTO auth.users(id, email, email_confirmed_at, raw_user_meta_data)
  VALUES (sender, 'chat-email-sender@example.test', now(), '{}'),
         (recipient, 'chat-email-recipient@example.test', NULL, '{}');
  INSERT INTO public.relationships(user_low, user_high)
  VALUES (least(sender, recipient), greatest(sender, recipient));
  SELECT c.id INTO STRICT conversation FROM public.conversations c
  JOIN public.relationships r ON r.id = c.relationship_id
  WHERE r.user_low = least(sender, recipient) AND r.user_high = greatest(sender, recipient);

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', sender::text, true);
  PERFORM public.send_chat_message(conversation, no_email_message, 'Unconfirmed recipient');
  IF has_function_privilege(current_user, 'public.claim_chat_emails()', 'execute')
    OR has_table_privilege(current_user, 'public.chat_email_outbox', 'select')
    OR has_table_privilege(current_user, 'public.chat_email_eligible_recipients', 'select') THEN
    RAISE EXCEPTION 'Authenticated users cannot read email delivery data';
  END IF;
  BEGIN
    INSERT INTO public.chat_email_preferences VALUES (recipient, false);
    RAISE EXCEPTION 'Sender was allowed to modify the recipient preference';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.chat_email_outbox WHERE message_id = no_email_message) THEN
    RAISE EXCEPTION 'Unconfirmed recipient should not get an email';
  END IF;
  UPDATE auth.users SET email_confirmed_at = now() WHERE id = recipient;

  SET LOCAL ROLE authenticated;
  PERFORM public.send_chat_message(conversation, first_message, 'Confirmed recipient');
  PERFORM public.send_chat_message(conversation, first_message, 'Confirmed recipient');
  PERFORM public.send_chat_message(conversation, next_message, 'Same email window');
  RESET ROLE;
  IF (SELECT count(*) FROM public.chat_email_outbox WHERE recipient_id = recipient) <> 1 THEN
    RAISE EXCEPTION 'A retry or additional message created a duplicate notification';
  END IF;
  IF (SELECT count(*) FROM public.notifications
      WHERE user_id = recipient AND kind = 'message' AND entity_id = conversation) <> 3 THEN
    RAISE EXCEPTION 'In-app alerts should track every new message independently of email limits';
  END IF;
  UPDATE auth.users SET email = 'chat-email-updated@example.test' WHERE id = recipient;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT job FROM public.claim_chat_emails() WHERE message_id = first_message;
  IF job.email IS DISTINCT FROM 'chat-email-updated@example.test' OR job.attempts <> 1 THEN
    RAISE EXCEPTION 'Worker must get the current confirmed recipient address';
  END IF;
  IF EXISTS (SELECT 1 FROM public.claim_chat_emails() WHERE message_id = first_message) THEN
    RAISE EXCEPTION 'A leased notification was claimed twice';
  END IF;
  PERFORM public.finish_chat_email(first_message, 1, 'retry');
  RESET ROLE;

  -- Allow the retry and simulate the recipient opting out before it runs.
  UPDATE public.chat_email_outbox SET available_at = now() WHERE message_id = first_message;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', recipient::text, true);
  INSERT INTO public.chat_email_preferences VALUES (recipient, true)
    ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled;
  INSERT INTO public.chat_email_preferences VALUES (recipient, false)
    ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT job FROM public.claim_chat_emails() WHERE message_id = first_message;
  IF job.email IS NOT NULL OR job.attempts <> 2 THEN
    RAISE EXCEPTION 'Worker ignored an opt-out or failed to retry';
  END IF;
  PERFORM public.finish_chat_email(first_message, 1, 'sent');
  PERFORM public.finish_chat_email(first_message, 2, 'skipped');
  RESET ROLE;
  IF (SELECT outcome FROM public.chat_email_outbox WHERE message_id = first_message)
    IS DISTINCT FROM 'skipped' THEN
    RAISE EXCEPTION 'A stale worker overwrote the current lease';
  END IF;

  UPDATE public.chat_email_outbox SET window_start = window_start - interval '15 minutes'
  WHERE message_id = first_message;
  PERFORM set_config('request.jwt.claim.sub', sender::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.send_chat_message(conversation, skipped_message, 'Recipient opted out');
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.chat_email_outbox WHERE message_id = skipped_message) THEN
    RAISE EXCEPTION 'An opted-out recipient was queued';
  END IF;

  UPDATE public.chat_email_preferences SET enabled = true WHERE user_id = recipient;
  next_message := gen_random_uuid();
  SET LOCAL ROLE authenticated;
  PERFORM public.send_chat_message(conversation, next_message, 'Block before delivery');
  RESET ROLE;
  INSERT INTO public.blocks(blocker_id, blocked_id) VALUES (recipient, sender);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT job FROM public.claim_chat_emails() WHERE message_id = next_message;
  IF job.email IS NOT NULL THEN
    RAISE EXCEPTION 'A blocked conversation was eligible for email';
  END IF;
  PERFORM public.finish_chat_email(next_message, job.attempts, 'skipped');
  RESET ROLE;
END;
$$;

ROLLBACK;
