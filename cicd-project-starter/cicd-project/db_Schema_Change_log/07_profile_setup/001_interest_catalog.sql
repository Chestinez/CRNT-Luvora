-- Install the shared interest choices independently of demo accounts.
INSERT INTO public.interests (slug, label)
VALUES ('art', 'Art'), ('coffee', 'Coffee'), ('cooking', 'Cooking'), ('cycling', 'Cycling'),
       ('hiking', 'Hiking'), ('music', 'Music'), ('photography', 'Photography'), ('reading', 'Reading')
ON CONFLICT (slug) DO NOTHING;
