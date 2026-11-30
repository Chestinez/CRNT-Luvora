# Discovery upgrade for development

## Apply the database changes

For a database already running the team's `development` schema, apply the files
listed under `discoveryUpgrade` in the [migration manifest](../scripts/luvora-migrations.cjs),
in order. The first file adds structured compatibility. The last adds For You views
and invitation attribution. Run the SQL against the same Supabase project that
supplies Auth, PostgreSQL, and Storage for the app.

On a fresh project apply `developmentBaseline` first, then `discoveryUpgrade`.
On a project already used for feature testing, compare its applied migrations with
the manifest and apply the missing files in order. Some migrations install named
policies and functions and are intended to run once.

The upgrade uses the existing accounts, profile tables, photos, assessments,
preferences, and connections. It replaces some ranking functions and invalidates
old For You ranking snapshots. The test suites load the development baseline,
create existing profile data, and verify it survives the upgrade. Demo seed SQL,
the demo visibility reset script, and the fictional roster are optional tools.

## Verify the application

1. Start the app from the project folder with `npm start` and the normal `.env.dev`.
2. Sign in with two development test accounts. Complete profile basics, a primary
   photo, and the 15-question compatibility questionnaire. Use My Profile to
   check the saved information and Settings to enable Discovery visibility.
   The MBTI assessment is optional.
3. The local startup skips face verification. To test the approval flow, follow
   the [local demo guide](signed-in-demo.md#test-discovery-while-face-verification-is-unfinished)
   to require verification again.
4. Open Discovery and browse linked profiles, photos, details, and search. Check
   that Likes and invitations work and that connections pause single-profile browsing.
5. Enable **Personalize For You** under **Settings → Recommendation settings**.
   Follow the [ranking and feedback checks](compatibility-testing.md#verify-for-you-learning).

The private Storage bucket is `profile-photos`. Profile uploads are saved as
WebP, so the bucket must permit `image/webp`. Demo portraits are supplied
from a local folder for seed runs.
