# Verification and research limits

- The initial migration, follow-up migration, 120-profile seed, and discovery/story API integration test have run successfully against local PostgreSQL. Browser rendering and benchmark timing have not been verified here.
- The calculation tests exercise pure modules; the integration test covers the seeded discovery and story read paths, not every database constraint or write transition.
- `ranking_snapshots` stores a full ranking for one hour. On a large dataset, storage and recalculation costs grow with eligible population. Evaluate cache invalidation after edits and blocks.
- The browser's developer explanation shows both directional values. A real app must keep the other person's private preferences confidential.
- The story endpoint uses an initial pair-aware heuristic for couple posts. Two-person posts require two approvals at query time, but publication workflow endpoints are not implemented.
- The Algorithm Laboratory runs real local semantic models on synthetic inputs. Live recommendations still use the structured scorer. The laboratory uses labelled challenge pairs, with unlabelled distractors to test ranking and scale.
- Questionnaire onboarding, collaborative filtering, a trained dating ranker, and bandit experiments remain future work.
- No identity verification, moderation, authentication, retention cleanup, or protection for a public service is implemented.
- Synthetic data and simulated interactions cannot establish real attraction, fairness, or relationship success.
