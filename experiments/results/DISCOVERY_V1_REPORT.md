# Luvora Discovery V1 feasibility report

**Decision.** The prototype demonstrated that Luvora can learn changing content interests, update a feed of fictional posts and relationship stories, and keep dating preferences separate. P1, the topic-only ranker, is the strongest starting point on this dataset. Real-user relevance and a networked deployment remain open.

## What was integrated

The existing app, migrations 001–004, profile and story ranking, V2 and V3 reports, embedding helpers, and isolated PostgreSQL setup were inspected. The update mounts the Discovery router in the existing Express app before static handling and links to the new lab from the matching laboratory. Matching and onboarding modules require no changes.

Migration `005_discovery_v1.sql` adds Discovery-only event, settings, embedding, snapshot, and delivery tables. The SQL repository uses the existing posts, topics, blocks, confirmed relationship pairs, and participant approvals. It maps existing relationship posts to `relationship_story` and returns public text from active synthetic authors. Both approvals are required for a linked pair. Drafts, private posts, blocked authors or partners, and withdrawn consent are checked again when retrieving a page or accepting feedback.

The development-only routes live under `/api/discovery`. A signed, HTTP-only synthetic session selected through `POST /session` scopes `GET /feed`, `POST /interactions`, `GET/PATCH /interests`, `POST /interests/reset`, and `GET /lab/results`. `GET /personas` lists fixture personas. The public lab page and API are gated by `LUVORA_DISCOVERY_LAB=1` outside production. This session exists to switch between named fixtures. Real accounts will need the main app’s identity and authorization system.

## Learner and rankers

- The event log uses a server clock, monotonic sequence, scoped idempotency key, and per-viewer transaction for writes. Like and save can be undone. Repeating an active action does not add evidence or refresh its decay. Browser impressions require a matching position on a delivered feed page and add zero affinity.
- Opens contribute 0.15, likes 1, saves 2, More like this 3, and Not interested −2. Weight is split across tags, decayed with 5-day and 45-day half-lives, blended 65:35 toward recent feedback, then bounded with tanh. Stronger explicit signals outweigh curiosity. Hiding excludes the exact post. Follow and Show less are explicit topic controls.
- The reset starts a new learning window and preserves likes, saves, hides, follows and topic controls. The prototype retains historical rows for replay and deduplication. Disabling personalization uses a fresh, diverse feed without the behavioral exposure penalty and continues to respect hides.
- P0 uses freshness and diversity. P1 adds learned topic affinity. P2 uses a global positive embedding centroid with a bounded penalty for similarity to a separate negative centroid. P3 combines topic affinity and same-model semantic similarity with topic-specific positive centroids. P4 adds topic repetition penalties and a small exploration bonus every fifth slot. All modes use identical eligible pools in the comparison and apply the same recent-exposure treatment while personalization is enabled.
- BGE `Xenova/bge-small-en-v1.5` revision `ea104dacec62c0de699686887e3f920caeb4f3e3`, q8, uses normalized CLS pooling for title/body document embeddings. The existing BGE helper applies no query instruction to document text. PostgreSQL tracks the pinned version and source hash. Changed text falls back to non-vector scores until the embedding refresh runs. The feed uses the full eligible lab pool. The optional same-model pgvector nearest query is tested separately for a future larger candidate pool.

## Experiment

The corpus contains 48 authored fictional texts across eight tags. Each tag has two different texts for development, validation and held-out evaluation. The 16-item validation and 16-item held-out candidate pools are distinct. Synthetic feedback uses the development examples. The adaptation trajectory also uses validation examples as additional feedback while keeping held-out candidates distinct. Nine scripted scenarios cover stability, interest shift, mixed interests, negative and contradictory feedback, cold start, repeat exposure, reset, and smaller-author discovery. Seven scenarios have rule-based relevance grades of 0, 1, or 3. Cold and reset are included in coverage but excluded from relevance averages.

Relevance grades are based on designated topic labels. This construction favors models that use accurate tags and cannot establish user satisfaction. It gives the embedding model a chance to connect differently worded posts, but does not independently label semantic matches between different tags. There is no popularity prior or modeled creator audience size.

| Ranker | nDCG@5 | nDCG@10 | Precision@5 | Recall@5 | Pairwise accuracy | Topics in top 5 |
|---|---:|---:|---:|---:|---:|---:|
| P0 · Freshness and diversity | .144 | .294 | .200 | .250 | .409 | 5.00 |
| P1 · Topics | .951 | .966 | .543 | .679 | .802 | 4.00 |
| P2 · BGE global centroid | .456 | .517 | .429 | .536 | .638 | 4.89 |
| P3 · Hybrid | .930 | .956 | .514 | .643 | .819 | 4.11 |
| P4 · Hybrid, diversity and exploration | .780 | .871 | .429 | .536 | .746 | 4.44 |

P4 increased topic coverage from 4.11 to 4.44 versus P3 and reduced mean repeated content in the top five from 4.4% to 2.2%, with a loss in nDCG@5. P1 moved outdoors from zero to two slots in the held-out top five after the first scripted outdoors like. After four likes, outdoors affinity was 0.824 and older gaming affinity was still 0.225. The held-out pool contained exactly two outdoors posts. The SQL and domain tests also verified the effects of negative feedback, recovery, reset, and a zero-learning impression.

## Executed verification and timings

- Existing Node regression suite passed 17 tests.
- Discovery Node suite passed 12 reported tests, including six domain tests and five SQL/Express checks within the SQL suite. The in-process PostgreSQL test ran the existing migrations and the new migration with pgvector.
- Playwright Chromium smoke passed at mobile and desktop sizes using the real frontend, Express handler, and isolated database through an intercepted browser transport. It verified the cold feed, impression logging, save and reload, explanations, and opt-out.
- The four networked Playwright journeys were discovered. The isolated server hit PostgreSQL loopback `EACCES`, and a separate Chromium navigation attempt returned `ERR_NETWORK_ACCESS_DENIED`. The legacy V3 SQL suite also stopped on loopback `EACCES`. No networked or V3 SQL pass is reported.
- Actual BGE loaded in 925.0 ms and embedded all 48 posts in 596.6 ms. The experiment process reported 113.6 MiB RSS after inference and ranking.

| Isolated measurement | Samples | p50 | p95 |
|---|---:|---:|---:|
| Feed service, including SQL | 20 | 18.7 ms | 34.5 ms |
| Event ingestion | 20 | 9.8 ms | 18.8 ms |
| Interest replay and read | 20 | 10.0 ms | 23.9 ms |
| pgvector lookup with one indexed-by-key fixture vector | 20 | 5.8 ms | 8.5 ms |
| Express feed request dispatched in process | 20 | 37.6 ms | 61.5 ms |

Express timing includes routing and serialized JSON generation. Live HTTP network latency and realistic PostgreSQL load were unavailable. Full-catalog replay, snapshot persistence and vector lookup should be profiled against larger catalogs and histories.

## Run in the existing project

From the existing project folder with dependencies installed and its local PostgreSQL running:

```powershell
$env:LUVORA_DISCOVERY_LAB = '1'
npm run db:migrate
npm run discovery:seed
npm run discovery:embed
npm run dev
```

Open `http://localhost:3000/discovery-lab.html`. Precompute embeddings after publishing or meaningfully editing a lab post with `npm run discovery:embed`. The prototype exposes no post editing or partner consent management UI. It uses fictional approved pairs from the seed and existing publication records.

```powershell
npm test
npm run test:discovery
npm run test:discovery:browser
npm run test:discovery:e2e
npm run experiment:discovery
```

The browser commands use Playwright Chromium. Install it with `npx playwright install chromium` if needed, or set `DISCOVERY_CHROME` to a local Chromium executable. The networked suite requires loopback permission. The experiment writes `experiments/results/DISCOVERY_V1_RANKING.json` with per-split metrics, top-five items, model timings and the adaptation trajectory.

A pilot can compare P1 with P3 on posts judged for relevance independently of topic tags. Production integration also needs the teammate-owned identity, publish and consent workflows, retention policy, and a bounded candidate strategy. The current lab can test ranking and user control without any questionnaire fields.
