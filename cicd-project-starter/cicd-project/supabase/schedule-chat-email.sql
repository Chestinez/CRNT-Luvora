-- Enable Supabase Cron (pg_cron) and pg_net before running this in the SQL Editor.
-- Vault must contain chat_email_project_url and chat_email_worker_secret.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name = 'chat_email_project_url' AND decrypted_secret LIKE 'https://%'
  ) OR NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name = 'chat_email_worker_secret' AND length(decrypted_secret) >= 32
  ) THEN
    RAISE EXCEPTION 'Configure chat_email_project_url and chat_email_worker_secret in Vault first.';
  END IF;
END;
$$;

SELECT cron.schedule('luvora-chat-email', '* * * * *', $job$
  SELECT net.http_post(
    url := rtrim(project.decrypted_secret, '/') || '/functions/v1/chat-email',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-chat-email-secret', secret.decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  FROM vault.decrypted_secrets project
  CROSS JOIN vault.decrypted_secrets secret
  WHERE project.name = 'chat_email_project_url' AND secret.name = 'chat_email_worker_secret';
$job$);
