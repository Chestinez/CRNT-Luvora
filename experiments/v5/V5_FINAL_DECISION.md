# Luvora V5 decision

**Use structured reciprocal compatibility as the default and trial confidence-gated reciprocal harmonic ranking in For You.** The minimum of the two directional scores won on the pooled synthetic metric, while harmonic ranked better in the sustained-shift slice and was close overall. Both are working lab options. Keep the minimum as a challenger and use structured matching at cold start. The exact deployment combination of harmonic ranking with an explicit all-cold fallback and monitored rollout was not benchmarked as its own method.

## Held-out ranking

The benchmark ran 12 rankers on nine independent held-out simulations of 144, 480 and 1,000 profiles. Each had 100 queries and up to 40 mutually eligible candidates per query. The table reports macro averages across runs. nDCG is a ranking metric on graded synthetic outcomes. It is not a match rate.

| Ranker | Mutual nDCG@5 | Mutual nDCG@10 | Forward nDCG@10 | Reverse nDCG@10 |
|---|---:|---:|---:|---:|
| Structured compatibility | .331 | .374 | .480 | .477 |
| Fixed 80/20 | .331 | .377 | .487 | .474 |
| Adaptive numerical traits | .334 | .377 | .488 | .474 |
| Adaptive traits and tags | .341 | .389 | .528 | .465 |
| Viewer only | .294 | .345 | .546 | .395 |
| Reciprocal harmonic | .345 | .389 | .495 | .493 |
| Reciprocal geometric | .343 | .388 | .494 | .492 |
| Reciprocal minimum | .351 | **.395** | .502 | .489 |
| Supervised reranker | .172 | .207 | .393 | .300 |
| Popularity | .246 | .283 | .433 | .396 |
| Item neighbors | .255 | .295 | .440 | .406 |
| User neighbors | .252 | .289 | .430 | .406 |

| Mechanism | Fixed 80/20 | Adaptive tags | Reciprocal harmonic | Reciprocal minimum |
|---|---:|---:|---:|---:|
| Stated preference dominates | .613 | .582 | .596 | **.616** |
| Hidden latent affinity | .240 | **.255** | .248 | .249 |
| Changing preferences and biased exposure | .278 | **.330** | .323 | .321 |

The reciprocal minimum scored .395 overall, with individual runs from .235 to .626. Harmonic scored .389 and produced the closest directional balance. In the sustained-shift slice, harmonic scored .391, tags .383, minimum .378 and fixed 80/20 .358. When using the new-profile slice for viewers, structured achieved .410 versus .395 for minimum and .402 for harmonic. In the no-interaction viewer slice, adaptive tags and structured both scored .403 because the personal signal correctly fell back. Stronger reciprocal methods can still react to available reverse-side evidence. These are descriptive slices with different sample sizes. The JSON includes each sample count and per-query ranks.

The supervised experiment trained on 6,432 impressions with 630 synthetic accepted-request outcomes. Its target differs from the independent graded mutual relevance used for ranking. It underperformed even simple popularity, which makes the result a warning about this target and data regime. It does not establish the performance of LightFM, RecBole or other unavailable models.

## What adapts and what does not

- Validation chose 30-day and 90-day half-lives with a 35% ceiling for the confidence-blended tag learner. That setting applies to the evaluated adaptive blend. The live lab defaults to 7 and 45 days with a 25% cap for hands-on inspection. The reciprocal methods use their own bounded per-direction blend. These are experiments, not estimates of how long attraction lasts.
- The deterministic shift test replaced older lively evidence with multiple fresh quiet-profile interactions. It reversed the preference signal. A separate fixed-pool world had 11 eligible comparison profiles but zero quiet-profile positive actions after the simulated shift through day 69. Its learned rankers never put a quiet profile in the top five. More recency weighting could not substitute for exposure.
- The catalogue kept quiet evenings, introversion, soft-spoken speech, shyness and calm under pressure separate. Lexical aliases found seven of 12 authored positive examples and abstained on bare “quiet.” BGE and E5 retrieved an intended tag at rank one on 12 of 12 positive examples, but both produced a forced suggestion for ambiguous “quiet.” These are small authored cases with vocabulary overlap. Keep exact aliases and confirmed tags in the prototype. A semantic suggestion can go to user review.
- Repeated saves and request retries add no extra evidence. Stored compact profile features keep the version the viewer saw. Edits affect fresh ranking and blocks stop new delivery. The lab opt-out ranks with structured scoring, and reset clears fictional learning and deliveries.

## Exposure experiment

Across eight 600-round simulations with four fixed arms, mean reward was .233 for greedy, .448 for epsilon-greedy, .436 for UCB and .384 for uniform. Popularity ranking also had lower catalogue coverage (.341) and higher exposure Gini (.780) than structured ranking (.819 and .420). The bandit test is a toy policy comparison, not an online dating trial.

The randomized logger stored its actual conditional selection probability. On one 600-round log, first-party inverse-propensity scoring estimated .516 for a fixed target arm whose simulator mean was .510. The effective sample size was 131.2 despite 437 matching rows. These numbers support evaluating randomized exploration in the lab. They do not authorize off-policy claims for the existing feed, which has no validated selection propensities.

## Reproducibility and execution status

Development, validation and test use distinct seeds and profile worlds. The reranker uses only features from before day 28 and training outcomes from days 28–39. Validation selects hyperparameters on day 53. Held-out scoring uses information strictly before day 64. Label mechanisms mix stated alignment, private latent affinity, independent pair effects, popularity and temporal shifts. Those hidden variables are available only to the simulator. The unit tests verify that removing future events leaves cutoff inputs unchanged.

The full experiment took 42.7 seconds with approximately 328 MiB process RSS at completion on the tested Node/Windows runtime. Average sorting and metric evaluation for 100 pools took roughly 6–8 ms per method once features had been built. Twelve V5 feed calls using actual Express code and in-process PostgreSQL measured 8.3 ms median and 12.6 ms p95. This includes the small session’s SQL and ranking work, and excludes TCP, network concurrency and production-scale request costs.

All 42 Node checks passed, including the V5 domain and SQL/Express tests and existing Discovery, bio, and matching checks. Chromium passed the V5 and Discovery socket-free smoke journeys. V3 SQL and the networked Discovery test server failed to start because the environment denied TCP loopback. PyPI DNS blocked all five external package installs. The Docker Desktop engine denied access. See [the library audit](V5_LIBRARY_AUDIT.md) for which experiments are blocked and which are optional. No score was assigned to an unavailable package.

## What to ship for the school prototype

1. Keep mutual eligibility and explicit preferences authoritative. Continue using structured reciprocal compatibility for cold start and for the Compatibility view.
2. In the experimental For You feed, add bounded, confidence-aware harmonic ranking from recent and long-term confirmed traits and tags. Keep visible-version event capture, separate forward and reverse signals, reset and opt-out. Display aggregate evidence without another user’s private inputs.
3. Keep the minimum, BGE bio tie-breaker and controlled exploration as separate flags for further comparison. Retain historical research artifacts. Before calling any algorithm better for real users, collect consented exposure and explicit feedback, predefine a two-sided outcome, verify subgroup and cold-start behavior, and use a prospectively evaluated split.

See [the integration contract](V5_INTEGRATION_CONTRACT.md) and the machine-readable files in `results/`. The broader research remains open for approved external runtime comparisons, a real-user outcome study, networked Playwright, and production integration with the final onboarding and data lifecycle.

[V5.1 repository benchmark and current feed](V5_REPOSITORY_BENCHMARK.md) adds same-cohort comparison metrics, the current API latency probe, and the snapshot eligibility fix.

