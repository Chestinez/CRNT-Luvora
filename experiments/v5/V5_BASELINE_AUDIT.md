# V5 baseline audit

The base is the existing Luvora prototype with migrations 001–006, V3 onboarding, Discovery V1, and the applied profile-bio patch. The root README still describes some older behavior. The runtime sources below were used as the baseline. The target directory was readable through PowerShell. Git could not enter it and reported Permission denied, so a branch could not be created and its name could not be determined. The V5 patch was checked against copies of the original bytes for each existing file touched.

| Area | Existing implementation | V5 reuse or gap |
|---|---|---|
| Profiles | `src/repositories/profiles.js` maps profiles, desired traits, blocks and mutual connection counts | Reuse the scorer contract. The lab uses explicit fixture adapters and keeps unknown dimensions missing. |
| Eligibility | `src/recommendations/eligibility.js` applies both users' hard settings, visibility, blocks, availability and match limits | Reused in every ranker and fixture exposure. The lab adds explicit tag exclusions. |
| Compatibility | `src/recommendations/scoring.js` calculates two directional structured scores and their harmonic mean | Used for the structured baseline and as input to all gated adaptive methods. |
| For You | `src/recommendations/learning.js` and `feed.js` implement fixed 80/20. `src/app.js` stores romantic events and recalculates traits on a save or request. | Existing code is retained. Offline fixed80 reuses the existing functions and simulates recalculation at the last save or request; same-day events use day-level granularity. |
| Profile history | Legacy trait replay joins current target traits. The optional bio learner stores and verifies a source hash. | A separate fictional lab stores compact trait/tag features and version hashes from the delivered card. No historical raw bios are copied. |
| V3 onboarding | `src/onboarding*.js`, V3 migrations, optional confirmed evidence, and BGE/E5 inference helpers | Existing confirmation and edit behavior stays in its own module. The trait audit uses the pinned embedding models. |
| Discovery V1 | `src/discovery/` and the Discovery lab handle content feedback, decay, exposure and controls | Its interest state and events are separate from dating. Existing suite remains a regression gate. |
| Tests | Node root tests, PGlite and pgvector, networked Playwright, and an in-process Chromium harness | Added domain, integrated SQL/Express and Chromium tests. Native TCP loopback was denied. |

The original UI posts saves. The original API accepts opens, saves, dismissals, Not my type and connection requests. Opens can be weak evidence during recalculation. Dismissals and Not my type have zero legacy learning weight. The bio lab uses only saves and requests. Existing scores refresh when a new snapshot is created. Older production-style feed snapshots retain their original scores for pagination.

Historical A–E, V3, Discovery and profile-bio results are kept in `experiments/results/`. V5 writes to `experiments/v5/results/`. The V5 server and migration are scoped to fictional sessions and have no dependency on the teammate’s eventual questionnaire schema.

