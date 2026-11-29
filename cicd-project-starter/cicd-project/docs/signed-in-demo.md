# Signed-in profile demo

The roster contains six fictional profiles with varied compatibility answers.
Each profile needs a portrait and has all 15 answers. Three profiles also have a
published MBTI result. The script submits both questionnaires through the app.
Keep the test portraits in a local folder outside the checkout. Use PNG filenames
matching the email prefixes in the roster, such as `nisha.png`.

| Account              | MBTI    | Profile interests             |
| -------------------- | ------- | ----------------------------- |
| `nisha@luvora.test`  | INFJ    | Hiking, coffee, art           |
| `marcus@luvora.test` | Skipped | Hiking, coffee, photography   |
| `clara@luvora.test`  | ENFP    | Art, cycling, music           |
| `iman@luvora.test`   | Skipped | Cooking, hiking, reading      |
| `meilin@luvora.test` | ISTJ    | Reading, coffee, art          |
| `arjun@luvora.test`  | Skipped | Cooking, cycling, photography |

## Fill pre-created development accounts

1. In the development Supabase project, create and auto-confirm the six test
   addresses above in **Authentication → Users**. Use the same dedicated test
   password for those six accounts.
2. In the app folder, run `npm.cmd start`. The regular app uses `.env.dev`.
   Upload a primary photo through each account, or set
   `LUVORA_DEMO_PORTRAITS_DIR` before running the loader.
3. In a second PowerShell 7 window in the app folder, run:

   ```powershell
   $env:LUVORA_DEMO_PASSWORD = Read-Host 'Seed account password' -MaskInput
   node scripts/create-signed-in-demo.cjs --existing-users
   Remove-Item Env:LUVORA_DEMO_PASSWORD
   ```

   If the app runs on a different loopback port, set `APP_ORIGIN` in that
   window to the app URL before running the script.

The loader checks all six logins before editing any profiles. It fills profile
details and questionnaire answers for those accounts and preserves any existing
primary photos. This mode uses only the app APIs and leaves face verification
and Discovery visibility to the normal app rules. No second environment file is
needed for this mode.

### Turn on Discovery visibility for the roster

Once the six accounts have completed profile setup, run this in PowerShell 7
from the app folder. Set `APP_ORIGIN` to the local app URL if you are using a
different port, such as `http://127.0.0.1:3012`.

```powershell
$env:LUVORA_DEMO_PASSWORD = Read-Host 'Seed account password' -MaskInput
node scripts/create-signed-in-demo.cjs --visibility-only
Remove-Item Env:LUVORA_DEMO_PASSWORD
```

This command checks every seed login and onboarding status before enabling
visibility through the normal privacy settings API. It skips accounts that are
already visible. For an account outside the roster, use **Settings → Privacy**.

### Test Discovery while face verification is unfinished

Apply [the Discovery override migration](../db_Schema_Change_log/08_dev_discovery/001_face_verification_override.sql)
once to the development database after the other Luvora migrations. Start the
app from PowerShell with the temporary override enabled:

```powershell
$env:LUVORA_DEV_SKIP_FACE_VERIFICATION = '1'
npm.cmd start
```

Use the app on this computer. The override binds the app to loopback, is ignored
in production, and applies only to transactions from this instance. It does not
write verification records. Accounts still need completed onboarding and
Discovery visibility enabled.

To require approval again, stop the app with Ctrl+C and restart it after
removing the flag from that PowerShell window:

```powershell
Remove-Item Env:LUVORA_DEV_SKIP_FACE_VERIFICATION
npm.cmd start
```

## Start the local demo

Use a fresh local Supabase project. This mode uses the same migrations as the
database regression suite and accepts loopback database and API URLs.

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
   LUVORA_DEMO_PORTRAITS_DIR=<absolute path to the six local PNG portraits>
   ```

   Use a password of at least 12 characters with uppercase, lowercase, a
   number, and a symbol.

3. Run `node --env-file=.env.signed-in-demo scripts/create-signed-in-demo.cjs --serve`.
   The script signs in through the standard account routes, saves the profile
   basics, uploads a portrait and checks its signed URL, completes onboarding,
   and checks that each account can find the other five in Discovery and
   Compatibility recommendations. Reuse the same password when rerunning it. Omit
   `--serve` to verify and exit.
4. Open [Luvora login](http://127.0.0.1:3020/login) in two browser profiles or
   in a normal and private window. Sign in with the configured demo password.

The local profiles have a clearly marked verification fixture to exercise the
eligibility filter. The saved portrait appears in My Profile and fills the front
of an eligible Discovery card. The card shows the member’s initial when a photo
is missing or cannot be loaded.

## Hosted photo upload status

On 29 November 2026, the development tester confirmed that a primary profile
photo uploaded successfully through the hosted Supabase flow. The upload had
previously returned a Storage 404.

The app now builds the Storage client from the project origin, reports upload
and preview failures separately, and keeps the selected file available for an
upload retry. Local verification included 204 passing unit tests, a browser
check of both retry paths, and a Supabase smoke test using a project URL with
an extra REST path.
