# Luvora profile bio learning experiment

BGE helped separate candidates with equal structured scores in seven of eight authored pairs. The score differences were small, and the low-key-weekend example narrowly favored the distractor. This is evidence for testing bio similarity as an optional tie-breaker. The experiment used fictional profiles and did not measure whether real people would connect.

## What runs in the lab

- The flag `LUVORA_PROFILE_BIO_LAB=1` enables the signal in the local **For You** feed for synthetic viewers who allow behavioral personalization. The existing mutual eligibility pass selects candidates first. The Compatibility view and the score reported as preference alignment still use the existing scorer.
- Migration 006 adds an optional bio content hash to intentional romantic interactions. Saves and connection requests capture the current hash. The learner compares the recorded hash against the current eligible profile text and embedding. An edit invalidates earlier evidence for the changed text, including after its new version is embedded. Interactions recorded before hash capture provide legacy trait evidence.
- The lab uses the public `profiles.bio` field and precomputes BGE self-description embeddings in the existing `user_embeddings` table. It checks category, role, model version, visibility and source hash. Private onboarding text and desired-partner vectors are excluded. The public bio is still free text and can mix self-description with partner wishes. A dedicated self-lifestyle field would give that distinction a reliable source.
- The learner counts at most one intentional action per distinct profile and matching bio hash. A connection request outranks a save. Duplicate actions of the same strength preserve the earlier timestamp. It requires at least two distinct profiles. Future-dated events are excluded, and unavailable or blocked source profiles are omitted.
- The short window has a seven-day half-life and receives 65% of the semantic budget. The longer window has a 45-day half-life and receives 35%. Each window loses influence as its absolute evidence weight decays, even when cosine similarity stays the same. The total bio share is capped at five percentage points. Compatibility keeps 80%, and traits fill the unused part of the 20% learned share. Missing vectors and sparse history return the existing score.
- The normal For You cards show the applied bio weight and evidence count in their ranking explanation when the lab is enabled. The existing learning reset clears the romantic history and saved rankings that used the experimental learner. The feed rejects cached experimental rankings after a viewer opts out.

## Ranking experiment

The eight pairwise cases and intended winners were authored before scoring. Each case uses two older descriptions and two unseen candidates with equal compatibility and structured trait scores. All candidate pairs have the same trait-only rank by construction, so this isolates whether text can resolve the tie. The set includes a generic bio, negation, and a distractor that mentions relevant hobbies in its partner wishlist. Each result is one comparison on a small authored set.

| Ranker | Intended profile higher | Ties | Distractor higher |
|---|---:|---:|---:|
| Existing trait learner | 0 | 8 | 0 |
| Traits plus bio similarity | 7 | 0 | 1 |

The largest winning margin was 0.00322 in the generic-bio comparison. The low-key-weekend case lost by 0.00010, and the mixed self-description and wishlist contrast won by 0.00048. These differences are ranking score units. The margin sizes and the missed case support keeping this signal bounded.

The adaptation case starts with two quiet-weekend saves from 30 and 35 days ago. Fresh outdoors saves are then added one at a time.

| Fresh outdoors saves | Quiet candidate | Outdoors candidate | Applied bio share |
|---|---:|---:|---:|
| 0 | 0.62253 | 0.62220 | 0.80% |
| 1 | 0.62655 | 0.62667 | 2.35% |
| 2 | 0.63147 | 0.63290 | 3.90% |

The outdoors candidate edged ahead after one new save and the margin widened after two. This demonstrates responsiveness in the controlled case. A broader evaluation needs independent labels, reciprocal outcomes, and realistic exposure histories.

## Verification

- Node reported 37 passing checks across the existing top-level regression suite and the new profile-bio suite. The new coverage includes cold start, capped weights, duplicate events, elapsed-time decay, missing and stale embeddings, preference preservation, matching eligibility, reset, and user scoping.
- The profile integration test exercised the real Express endpoints with isolated PostgreSQL and pgvector through in-process dispatch. It used deterministic fixture vectors for persistence and API assertions. The experiment above used the pinned BGE q8 model for all 32 fictional descriptions. In that run the model loaded in 870.8 ms and embedded the descriptions in 321.3 ms. These are one-run local measurements, separate from feed request latency.
- The existing Discovery Chromium smoke test passed at mobile and desktop sizes through its socket-free harness. The new profile UI change was syntax checked. The live local PostgreSQL server and networked browser suites were outside this verification.

## Reproduce

Apply the patch in the existing prototype folder and start its usual local database.

```powershell
npm run db:migrate
$env:LUVORA_PROFILE_BIO_LAB = '1'
npm run profile-bio:embed
npm run dev
```

Open the existing homepage, switch to **For You**, and save two different profiles with public bios. The card explanations show the number of usable profiles and the effective share. Embedding refresh is an explicit lab command. Run it again after editing bios. A later profile editor can schedule it after writing a dedicated self-description.

```powershell
npm run test:profile-bio
npm test
npm run experiment:profile-bio
```

The SQL test uses Node 22.15 or newer for in-process module hooks. The BGE benchmark writes `experiments/results/PROFILE_BIO_EXPERIMENT.json`, including fixture descriptions, score margins, and timing. Collaborative models are a separate research phase.

