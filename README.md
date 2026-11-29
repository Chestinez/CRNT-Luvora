# Luvora Matching Algorithm Lab

Cheston’s AI-assisted research archive for the Luvora CA2 project. The lab uses fictional profiles and stories. Start with the [experiment timeline and team project links](docs/PROJECT-HANDOFF.md) or the [dated evidence index](docs/evidence/SOURCE-DATES.md).

The branch history groups the original local files by research milestone. Git dates describe the archive import. The evidence index records the earlier work dates and their sources. The [archive verification](docs/evidence/ARCHIVE-VERIFICATION.md) records the new test runs.

## Run the prototype

Requires Node 22+, Docker Desktop with Linux containers running, and npm package access. PostgreSQL is exposed on local port **5433** to avoid an existing server on the default port; the app remains on port 3000.

```powershell
Copy-Item .env.example .env
npm ci
docker compose up -d
npm run db:migrate
npm run db:seed
npm run dev
```

Open `http://localhost:3000`. The seed makes 120 fictional adults, eight dating stories, and five approved couple stories. Re-running the seed updates profiles; the recommendation data is deterministic from its fixed random seed. `npm test` runs the lab calculation and isolated-database regression suites. `npm run test:integration` checks the seeded API. `npm run benchmark` and `npm run evaluate` need a running seeded database.

## View tables in pgAdmin

Run `docker compose up -d --wait` after any Compose changes, then open `http://localhost:5050`. Sign in with the `PGADMIN_EMAIL` and `PGADMIN_PASSWORD` values in `.env` (the sample values are `admin@luvora-demo.com` and `luvora-admin`). The **Luvora PostgreSQL** server is pre-registered. Expand **Servers → Luvora → Luvora PostgreSQL → Databases → luvora → Schemas → public → Tables**. When prompted for the database password, enter `luvora` (the `POSTGRES_PASSWORD` in `docker-compose.yml`).

To see rows, right-click a table and choose **View/Edit Data → All Rows**. Good starting points are `profiles`, `user_traits`, `preference_items`, `interaction_events`, and `ranking_snapshots`. The ordinary demo seed leaves `user_embeddings` empty. The optional laboratory commands below populate it with real vectors for synthetic text. pgAdmin runs on the loopback address at port 5050 and uses Docker's internal hostname `db` and port 5432. The Windows host reaches PostgreSQL on port 5433.

## What works

- Both-way hard eligibility checks for adult age, availability, orientation, age range, blocks, and configurable match cap.
- Structured directional and reciprocal scores with a feature breakdown and coverage measure.
- Complete eligible catalogue, stored ranking snapshot, deterministic tie order, and opaque offset cursor for paging.
- A separate For You rank signal that learns cautiously from saved profiles. Impressions and dismissals do not teach attraction. A reset clears romantic events and learned state.
- Pair-aware ranking of approved synthetic couple stories, a PostgreSQL schema with pgvector, and a deterministic mock embedding utility.

## Current boundaries

The UI/API vertical slice uses structured features. The mock embedding utility is deliberately **non-semantic** and is not wired into ranking. Couple stories use pair-aware relevance, while dating stories sort by recency. Relationship approval workflows, questionnaire onboarding, trained rankers, collaborative filtering, and bandit experiments remain future work. Match policy is configurable with `MATCH_POLICY` and `MATCH_CAP`; the default is three active matches. The API has no authentication because every account is synthetic and local. Do not expose it publicly.

The mentor kit's original CI workflow and Jest/Playwright suites were not copied: they tested the old sample domain and its remote database. This prototype uses Node's built-in test runner. Add a database integration suite and local CI after the PostgreSQL path has been verified.

## Main API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/demo/users` | Pick a synthetic viewer |
| GET | `/api/profiles/:id` | Inspect own demo profile and preferences |
| GET | `/api/discover?viewer=UUID&mode=compatibility` | Create and page a ranking snapshot |
| GET | `/api/discover?viewer=UUID&snapshot=UUID&cursor=...` | Continue the same snapshot |
| POST | `/api/interactions` | Record a profile action with an idempotency key |
| GET, DELETE | `/api/learning/:viewerId` | Inspect or reset romantic learning |
| GET | `/api/stories` | Browse synthetic stories |

See [ALGORITHMS.md](docs/ALGORITHMS.md) for the maths and [LIMITATIONS.md](docs/LIMITATIONS.md) for the research gaps.

## Algorithm laboratory

Use **Algorithm laboratory** from the homepage, or visit `http://localhost:3000/laboratory.html` while the server is running. Select a saved run, a population seed and a challenge. Expand a result to see both text directions, the structured and model scores, and the expected outcome. The weight control shows how the same saved inputs rank at different B weights.

```powershell
npm ci
npm run experiment:quick
npm run experiment:full
npm run experiment:report
npm run experiment:weights
```

Quick uses one seed and one scoring pass. Full uses five population seeds, three fixed-input passes, and three timing sizes. The benchmark command runs the full matrix with its own run ID. Results are in `experiments/results`. Models run locally on the CPU after the initial download and use pinned ONNX revisions, q8 quantization, and a 128-token limit. The npm inference dependency is optional for the existing app. Set `EXPERIMENT_NLI=0` to skip NLI or `EXPERIMENT_BATCH_SIZE` to change the default batch of eight. The reports record any unavailable stages.

The offline experiment uses synthetic fixtures and can run without PostgreSQL. To inspect the same text and real vectors in pgAdmin, start the seeded Luvora database, then run:

```powershell
npm run experiment:seed
npm run experiment:embeddings
npm run experiment:vectors
```

These commands import namespaced text sections on existing demo accounts and reuse embeddings when the source hash and model revision match. The vector command uses pgvector cosine distance for same-category desired/self comparisons. The normal Compatibility and For You endpoints still use the existing structured scorer. [Research report](experiments/results/EXPERIMENT_REPORT.md)

The weight study reuses the frozen full run and compares original, rescaled, category, and budget-matched blends. Its rank graph uses the same seed and challenge controls as the rest of the lab. The rank graph remains tied to the frozen study run named above it. [Weight study](experiments/results/WEIGHT_STUDY.md)

### Hybrid V2

Open `http://localhost:3000/hybrid-v2.html` from the running app to try topic-guided Qwen extraction, review suggestions in your browser, compare three embedding models, and inspect reciprocal scores. Research rankings use independently authored simulated review rather than your browser preview decisions.

```powershell
npm run experiment:hybrid:infer
npm run experiment:hybrid:cross
npm run experiment:hybrid
```

The first command runs local CPU inference and checkpoints Qwen outputs. A first run downloads pinned models. The second evaluates the saved outputs and writes the Hybrid V2 report. To import the synthetic examples and pending suggestions to PostgreSQL, start the seeded demo database, run `npm run db:migrate`, then run `npm run experiment:hybrid:db`. The import uses separate category names and does not feed generated preferences into live discovery. [Hybrid V2 report](experiments/results/HYBRID_V2_REPORT.md)

### V3 onboarding and experiments

V3 is a local synthetic-persona demo. Start your existing database, then run these commands from the project folder:

```powershell
npm run db:migrate
$env:LUVORA_ONBOARDING_DEMO='1'
npm run dev
```

Open `http://127.0.0.1:3000/onboarding.html`. Choose a demo persona. Each description can be saved, analyzed asynchronously, skipped, or cleared. Direct entry is always available. Explicit phrase checks use a narrow deterministic vocabulary. The local Qwen preview is opt-in and all suggestions require review. Edits to source text invalidate its pending suggestions and vectors. Reviewed preferences remain active with a review notice until edited or removed. A direct preference takes precedence over a generated suggestion. Embeddings are available only as optional BGE or E5 evidence in the matching preview. The synthetic selector is not authentication for a deployed app.

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH='0'
npx playwright install chromium
npm test
npm run test:onboarding:integration
npm run test:e2e
npm run test:e2e:real
npm run experiment:v3:extraction
npm run experiment:v3:extraction -- --smol
npm run experiment:v3:matching
npm run experiment:v3:report
```

The V3 integration and Playwright suites start disposable PostgreSQL WASM instances with pgvector, accessed through the normal pg client. They do not use your development database. See [V3 E2E](experiments/results/V3_E2E_REPORT.md), [extraction](experiments/results/V3_EXTRACTION_REPORT.md), [matching](experiments/results/V3_HYBRID_REPORT.md), [review](experiments/results/V3_USER_REVIEW_REPORT.md) and [performance](experiments/results/V3_PERFORMANCE.md).

