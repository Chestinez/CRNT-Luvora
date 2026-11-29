-- Run against the intended development database. Preview mode changes nothing.
-- After reviewing the listed users, change 'off' to 'on' and run again to hide them.
BEGIN;
SET LOCAL luvora.retire_demo_profiles = 'off';

WITH candidates AS MATERIALIZED (
  SELECT p.user_id, u.email, p.display_name, verification.provider
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.user_id
  JOIN LATERAL (
    SELECT provider, status
    FROM public.face_verifications
    WHERE user_id = p.user_id
    ORDER BY submitted_at DESC, id DESC
    LIMIT 1
  ) verification ON verification.status = 'approved'
  WHERE p.is_discoverable
    AND (
      (verification.provider = 'luvora_demo_seed' AND lower(u.email) IN (
        'luvora-maya@example.com', 'luvora-ethan@example.com', 'luvora-aisha@example.com',
        'luvora-daniel@example.com', 'luvora-mei@example.com', 'luvora-farah@example.com'
      ))
      OR (verification.provider = 'luvora_discovery_seed' AND lower(u.email) IN (
        'luvora-leila@example.com', 'luvora-jonah@example.com',
        'luvora-nora@example.com', 'luvora-ravi@example.com'
      ))
      OR (verification.provider = 'luvora_compatibility_demo'
        AND u.raw_user_meta_data->>'luvora_demo' = 'compatibility'
        AND EXISTS (
          SELECT 1 FROM generate_series(1, 80) AS demo(n)
          WHERE u.id = ('f1400000-0000-4000-8000-' || lpad(demo.n::text, 12, '0'))::uuid
            AND u.email = 'luvora-compat-' || demo.n || '@example.test'
        ))
    )
), retired AS (
  UPDATE public.profiles p
  SET is_discoverable = false
  FROM candidates c
  WHERE p.user_id = c.user_id AND p.is_discoverable
    AND current_setting('luvora.retire_demo_profiles') = 'on'
  RETURNING p.user_id
)
SELECT c.user_id, c.email, c.display_name, c.provider, r.user_id IS NOT NULL AS hidden
FROM candidates c
LEFT JOIN retired r ON r.user_id = c.user_id
ORDER BY c.email;

COMMIT;
