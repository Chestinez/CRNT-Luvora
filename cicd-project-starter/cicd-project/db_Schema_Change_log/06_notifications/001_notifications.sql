-- Apply after 05_chat migrations. Transactional, recipient-only notifications.
BEGIN;
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('message', 'connection_request', 'matched', 'connection_ended')),
  entity_id uuid NOT NULL,
  event_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  UNIQUE(user_id, event_key)
);
CREATE INDEX IF NOT EXISTS notifications_user_time ON public.notifications(user_id, created_at DESC, id DESC);
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notifications TO authenticated;
GRANT UPDATE(read_at) ON public.notifications TO authenticated;
DROP POLICY IF EXISTS notifications_read_own ON public.notifications;
CREATE POLICY notifications_read_own ON public.notifications FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS notifications_update_own ON public.notifications;
CREATE POLICY notifications_update_own ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.notify_chat_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.notifications(user_id, kind, entity_id, event_key)
  SELECT cm.user_id, 'message', NEW.conversation_id, 'message:' || NEW.id
  FROM public.conversation_members cm
  WHERE cm.conversation_id = NEW.conversation_id AND cm.user_id <> NEW.sender_id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.notify_connection_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    INSERT INTO public.notifications(user_id, kind, entity_id, event_key)
    VALUES (NEW.recipient_id, 'connection_request', NEW.id, 'request:' || NEW.id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.notify_relationship_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_chat uuid; v_kind text; v_event text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  END IF;
  SELECT id INTO v_chat FROM public.conversations WHERE relationship_id = NEW.id;
  IF v_chat IS NULL THEN RETURN NEW; END IF;
  v_kind := CASE WHEN NEW.status = 'active' THEN 'matched' ELSE 'connection_ended' END;
  v_event := v_kind || ':' || NEW.id || ':' || coalesce(NEW.source_request_id::text, 'original');
  INSERT INTO public.notifications(user_id, kind, entity_id, event_key)
  VALUES (NEW.user_low, v_kind, v_chat, v_event), (NEW.user_high, v_kind, v_chat, v_event)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS messages_notify ON public.messages;
CREATE TRIGGER messages_notify AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.notify_chat_message();
DROP TRIGGER IF EXISTS requests_notify ON public.match_requests;
CREATE TRIGGER requests_notify AFTER INSERT ON public.match_requests FOR EACH ROW EXECUTE FUNCTION public.notify_connection_request();
-- Alphabetically after relationships_create_chat, so the conversation exists.
DROP TRIGGER IF EXISTS zz_relationship_notify ON public.relationships;
CREATE TRIGGER zz_relationship_notify AFTER INSERT OR UPDATE OF status ON public.relationships
  FOR EACH ROW EXECUTE FUNCTION public.notify_relationship_change();
REVOKE ALL ON FUNCTION public.notify_chat_message(), public.notify_connection_request(),
  public.notify_relationship_change() FROM PUBLIC, anon, authenticated;
COMMIT;
