# Signed-in profile demo

Use a fresh local Supabase project for these fictional accounts. The fixture
script uses the same migrations as the database regression suite and accepts
loopback database and API URLs. It leaves the existing hosted demo accounts alone.

## Start the local demo

1. With Docker running, initialize a separate local Supabase project and start
   it. Use its local URL, database URL, and keys from `supabase status`. Keep
   local email confirmations disabled for the fixture run.
2. In the folder containing Luvora's `package.json`, create a git-ignored
   `.env.signed-in-demo` with the local values:

   ```dotenv
   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
   SUPABASE_URL=http://127.0.0.1:54321
   SUPABASE_PUBLISHABLE_KEY=<local publishable or anon key>
   SUPABASE_SECRET_KEY=<local secret or service-role key>
   APP_ORIGIN=http://127.0.0.1:3020
   LUVORA_DEMO_PASSWORD=<local test password>
   ```

   Use a password of at least 12 characters with uppercase, lowercase, a
   number, and a symbol.

3. Run `node --env-file=.env.signed-in-demo scripts/create-signed-in-demo.cjs --serve`.
   The script signs in through the standard account routes, saves the profile
   basics, uploads a portrait and checks its signed URL, completes onboarding,
   and checks that both accounts appear in Discovery and Compatibility
   recommendations. Reuse the same password when rerunning it. Omit
   `--serve` to verify and exit.
4. Open [Luvora login](http://127.0.0.1:3020/login) in two browser profiles or
   in a normal and private window. Sign in with the configured demo password.

| Account              | Compatibility setup | MBTI                        | Primary photo              |
| -------------------- | ------------------- | --------------------------- | -------------------------- |
| `nisha@luvora.test`  | 15 answers          | 100 answers, published INFJ | Fictional outdoor portrait |
| `marcus@luvora.test` | 15 answers          | Optional quiz left blank    | Fictional café portrait    |

Both profiles have a clearly marked local verification fixture to exercise the
eligibility filter. The portraits are for profile display. My Profile shows
the saved photo. The Discovery card still uses the monogram until the viewer
photo integration is complete.

## Hosted photo upload status

On 29 November 2026, the development tester confirmed that a primary profile
photo uploaded successfully through the hosted Supabase flow. The upload had
previously returned a Storage 404.

The app now builds the Storage client from the project origin, reports upload
and preview failures separately, and keeps the selected file available for an
upload retry. Local verification included 204 passing unit tests, a browser
check of both retry paths, and a Supabase smoke test using a project URL with
an extra REST path.
