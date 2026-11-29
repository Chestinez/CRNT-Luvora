# V5.1 repository benchmark and current feed

## Which code runs today

The inspected project has migrations 001–006 and the optional profile-bio implementation. Migration 007 and the V5 lab files were absent. The existing main app serves `GET /api/discover`. It loads profile data, applies mutual hard rules, and calculates compatibility from two directional structured scores. Relationship goal, sociability, communication, planning and shared interests are weighted 30, 25, 20, 15 and 10 respectively when all features are available. Missing feature weights are redistributed across available features. The directional scores use the harmonic mean. In For You, the main feed blends 80% compatibility with 20% learned trait fit. The three numerical traits use a 45-day decay curve and are refreshed from stored events after a save or connection request. Optional V3 confirmed features and bio similarity can contribute under their local feature flags. When the bio experiment is enabled for an eligible synthetic viewer, it uses up to five points of the learned share. Discovery's content preferences are separate.

V5 experiments and the V5 lab are isolated. This cumulative patch adds them and fixes eligibility when the main feed serves an existing snapshot. The main scoring formulas stay in place. The fix keeps the original ranking and cursor positions while dropping candidates who have since become ineligible and filling available slots from the same snapshot.

## Same-pool results

The exchange contains 480 synthetic profiles and 100 held-out queries from the temporal mechanism at day 64. It uses 22,181 retained pre-cutoff event rows, or 17,032 distinct directed pairs after latest-feedback collapse. The collapsed set has 14,156 positives and 2,876 explicitly recorded rejections. No unseen pair is entered as a negative label. Eight evaluation viewers had no positive training history, and only two had one to five positives. Slice figures are descriptive. The V5 baselines use their frozen V5 feature values. The collaborative learners use the exact version-matched export. The native comparator uses a 16-factor NumPy model trained on the signed observations and three fixed seeds.

| Method | Mutual nDCG@10 | Cold viewer mutual nDCG@10 |
|---|---:|---:|
| Main structured scorer | .270 | .350 |
| Main fixed 80/20 | .268 | .350 |
| Same-training popularity | .255 | .210 |
| Native signed factorization | .268–.278 | .180–.207 |
| Native factorization with fixed80 cold fallback | .279–.290 | .350 |
| V5 reciprocal harmonic | **.312** | See metrics JSON |
| V5 reciprocal minimum | .307 | See metrics JSON |

The native model's best raw seed improved on fixed80 by about .010. Its paired bootstrap interval over queries was approximately −.033 to +.049. All three raw seed intervals cross zero. Warm score computation for up to 40 candidates was below 0.2 ms p95 in this process. The measured training time and package versions for each seed are in `results/repo-metrics.json`. Python model times exclude SQL and HTTP. The native comparator is separate from the named upstream implementations.

The new runner checks score count and finiteness, records forward, reverse and mutual nDCG, cold and sparse slices, warm scoring latency, training latency, candidate coverage, and paired uncertainty against fixed80. Each optional package can run in its own virtual environment and write to a separate output file. A missing package and a runtime failure have different statuses. A successful comparison needs the same candidate pool, cutoff and label definition.

## Named repository results and integration feasibility

PyPI DNS failed again for each named package with Windows error 11001. The research venv contained none of the packages and the cache check found no matching artifacts. The Docker engine returned access denied. The upstream test suites and the package-specific model runners therefore have no measured accuracy or runtime. The existing JavaScript comparators and the NumPy model ran independently.

| Repository | Intended test | Integration cost and boundary |
|---|---|---|
| LightFM | Item metadata and signed logistic loss using actual positives and explicit rejections | Offline Python trainer with metadata mapping and a score import. On Windows, the 1.17 source release can require a compiler. Verify cold metadata behavior and the package's conflicting notices before considering use. [LightFM docs](https://making.lyst.com/lightfm/docs/lightfm.html) · [Release files](https://pypi.org/project/lightfm/1.17/) |
| RecBole | PyTorch BPR on exposed positive/rejection pairs | A separate training environment and ID mapping. The research adapter supplies explicit pairs and bypasses default negative sampling. Its framework execution remains unverified. Repository license notices conflict, so keep the adapter in isolated research. [BPR API](https://recbole.io/docs/recbole/recbole.model.general_recommender.bpr.html) |
| Implicit | Positive-only item cosine neighbor benchmark | Smallest external integration candidate of the three if installation works. Train from a sparse interaction matrix and compare to the existing item-neighbor baseline. Treat native ALS and BPR as separate protocol choices due to their unobserved-item assumptions. [Implicit repository](https://github.com/benfred/implicit) |
| MABWiser | Epsilon-greedy and UCB in the existing simulator | Separate exploration-policy experiment, measured by reward and coverage. It does not train a profile scorer. [MABWiser documentation](https://fidelity.github.io/mabwiser/) |
| Open Bandit Pipeline | IPS on the V5 simulated randomized log | Offline evaluation. Real-feed claims would require trustworthy logged probabilities and policy overlap. [Open Bandit Pipeline](https://github.com/st-tech/zr-obp) |
| Gorse | Optional external recommendation service | Requires a runnable service and a data-sync contract. Preserve eligibility in Luvora. [Gorse repository](https://github.com/gorse-io/gorse) |

For the school prototype, the current structured feed and the experimental harmonic ranker already cover the core workflows with fewer moving pieces. If a package can be installed, run Implicit as the first collaborative check, then test whether LightFM's metadata improves cold profiles and whether RecBole's explicit-pair BPR improves warm users. Candidate eligibility remains owned by Luvora, and one-sided package scores need a separately tested reciprocal combination.

## Main API performance and pagination test

The benchmark called real Express endpoints and used an isolated PGlite PostgreSQL database. It seeded 120 and 1,000 synthetic profiles, warmed each path with four calls, and then timed 20 serial requests per configuration. Network, pooling, concurrency and production hardware were outside this measurement. The bio and onboarding flags were disabled for the patched run.

| Profile count | Fresh For You p50 / p95 | Cached For You p50 / p95 |
|---:|---:|---:|
| 120 | 68 / 99 ms | 32 / 43 ms |
| 1,000 | 400 / 604 ms | 179 / 320 ms |

The before probe returned both a newly blocked and a newly hidden profile when replaying the cached first page. The patched response returned neither, retained a full 12-card page, agreed with the fresh visible count of 997, and returned no repeated profiles on the next page. The two measurements ran separately, with changing machine load. Their differences are not a speedup claim. All 42 Node checks passed after the fix.

The main optimization target is repeated full-catalogue materialization. A fresh page loads all profile data during ranking and loads it again during page assembly. Cached pagination also reads the catalogue. An indexed query that retrieves only snapshot candidate IDs and current eligibility inputs can be tested against the present full-scan path, preserving visibility checks and stable cursors. After that, profile larger fixtures with real PostgreSQL and concurrent requests. For recommendation quality, add independently labelled or consented held-out outcomes with enough cold and sparse examples to compare the rankers reliably.

## Reproduce

From the patched repository with Node dependencies installed:

```powershell
npm test
npm run experiment:v5:feed
python experiments/v5/repo_benchmark.py
```

The feed benchmark uses an isolated in-process database. Python uses NumPy for the local comparator. Running the same evaluator with a package installed in its research-only environment uses the shared frozen export:

```powershell
python experiments/v5/repo_benchmark.py --engine lightfm --output experiments/v5/results/lightfm-metrics.json
python experiments/v5/repo_benchmark.py --engine recbole --output experiments/v5/results/recbole-metrics.json
python experiments/v5/repo_benchmark.py --engine implicit --output experiments/v5/results/implicit-metrics.json
```

The adapter implementations are in `external.py`. See [the V5 library audit](V5_LIBRARY_AUDIT.md) for targeted package releases and upstream links.

