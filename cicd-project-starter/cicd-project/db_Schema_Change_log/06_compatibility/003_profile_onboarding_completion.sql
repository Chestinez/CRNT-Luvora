BEGIN;

-- Invoker rights keep the existing per-user row policies in effect.
CREATE FUNCTION public.profile_onboarding_ready(person uuid, name text, birthday date, gender text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(btrim(name), '') IS NOT NULL
    AND birthday <= (current_date - interval '18 years')::date
    AND nullif(btrim(gender), '') IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.profile_photos p WHERE p.user_id = person AND p.is_primary)
    AND EXISTS (SELECT 1 FROM public.compatibility_assessments a
                WHERE a.user_id = person AND a.core_completed_at IS NOT NULL);
$$;

CREATE FUNCTION public.complete_onboarding_from_basics()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.onboarding_completed_at IS NULL AND public.profile_onboarding_ready(
      NEW.user_id, NEW.display_name, NEW.date_of_birth, NEW.gender) THEN
    NEW.onboarding_completed_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER complete_onboarding_from_basics
BEFORE INSERT OR UPDATE OF display_name, date_of_birth, gender ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.complete_onboarding_from_basics();

CREATE FUNCTION public.complete_onboarding_from_step()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Serialize simultaneous step saves before checking their committed results.
  PERFORM 1 FROM public.profiles
    WHERE user_id = NEW.user_id AND onboarding_completed_at IS NULL FOR NO KEY UPDATE;
  IF FOUND THEN
    UPDATE public.profiles SET onboarding_completed_at = now()
      WHERE user_id = NEW.user_id AND onboarding_completed_at IS NULL
        AND public.profile_onboarding_ready(user_id, display_name, date_of_birth, gender);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER complete_onboarding_from_photo
AFTER INSERT OR UPDATE OF is_primary ON public.profile_photos
FOR EACH ROW WHEN (NEW.is_primary) EXECUTE FUNCTION public.complete_onboarding_from_step();

CREATE TRIGGER complete_onboarding_from_compatibility
AFTER INSERT OR UPDATE OF core_completed_at ON public.compatibility_assessments
FOR EACH ROW WHEN (NEW.core_completed_at IS NOT NULL)
EXECUTE FUNCTION public.complete_onboarding_from_step();

-- Recognize users who finished before this migration, preserving visibility.
UPDATE public.profiles SET onboarding_completed_at = now()
WHERE onboarding_completed_at IS NULL
  AND public.profile_onboarding_ready(user_id, display_name, date_of_birth, gender);

COMMIT;
