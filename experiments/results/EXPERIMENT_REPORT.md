# Luvora algorithm experiment

Run 5d30f9b1-5ae2-416e-96b6-c3e0f2712912 · full · 2026-11-05T14:00:04.369Z

## Design

A uses the existing structured reciprocal scorer. B adds 20% clamped embedding cosine. C1 adds 10% sigmoid-scaled MS MARCO relevance. C2 discounts both text components by the NLI contradiction output. Each direction is blended separately and combined by harmonic mean. Hard eligibility is shared. Missing modality weights are renormalized.

Labels were authored before inference. Development and stress groups are separated from held-out queries. Metrics use judged candidates only because distractors are unlabelled. Each query has at most three judged candidates, so judged nDCG@5 and @10 coincide. Scenario wins compare the grade-2 and grade-0 cases on the first seed. No confidence interval is justified by this small, shared label set.

## Held-out comparison

| Method | Judged nDCG | Paraphrase wins | Negation wins | Reciprocity wins |
|---|---:|---|---|---|
| A | 0.836 | 0/3 (0 ties) | 0/3 (0 ties) | 0/2 (2 ties) |
| B | 0.809 | 0/3 (0 ties) | 0/3 (0 ties) | 1/2 (0 ties) |
| C1 | 0.803 | 0/3 (0 ties) | 0/3 (0 ties) | 1/2 (0 ties) |
| C2 | 0.863 | 0/3 (0 ties) | 3/3 (0 ties) | 1/2 (0 ties) |

### Embeddings in isolation

Raw forward cosine preferred the aligned paraphrase over the grade-0 comparison in 2/3 cases. The full hybrid is evaluated separately because structured features and the reverse direction also affect rank.

- talk — aligned cosine 0.432, grade-0 cosine 0.295.

- quiet — aligned cosine 0.402, grade-0 cosine 0.539.

- privacy — aligned cosine 0.411, grade-0 cosine 0.220.

Raw forward Cross-Encoder relevance preferred the aligned paraphrase in 3/3 cases. This is a grade-2 vs grade-0 comparison and does not assess the ordering of partial matches.

## NLI contradictions

Among 20 supported, labelled forward cases, TP 4, FP 4, TN 12, FN 0. Precision 0.500, recall 1.000, F1 0.667, FPR 0.250, FNR 0.000. Unsupported hypothesis rewrites abstain.

- talk-2 — “I enjoy debating issues in the news.” triggered a contradiction score of 0.965. Label rationale: Does not demonstrate listening behavior.

- talk-3 — “I try to give people space to speak, though I get carried away in debates.” triggered a contradiction score of 0.989. Label rationale: Qualified fit.

- parties-3 — “I enjoy occasional parties but most weekends are free.” triggered a contradiction score of 0.987. Label rationale: Lower frequency.

- conditional-3 — “I like outdoor trips in spring and autumn but usually skip the other seasons.” triggered a contradiction score of 0.972. Label rationale: Partial seasonal overlap.

## Stability and population sensitivity

160/160 identical complete rankings. Worst top-10 overlap 1.000. Maximum judged score delta 0.

| Method | 42 | 100 | 2026 | 7341 | 9999 |
|---|---:|---:|---:|---:|---:|
| A | 0.660 | 0.970 | 0.994 | 0.728 | 0.831 |
| B | 0.648 | 0.951 | 0.966 | 0.719 | 0.764 |
| C1 | 0.683 | 0.897 | 0.960 | 0.719 | 0.755 |
| C2 | 0.789 | 0.928 | 0.960 | 0.820 | 0.820 |

Seeds change structured traits and distractors while reusing the same text judgments. Most structured traits vary independently of text labels to isolate the added text signal. This measures sensitivity to synthetic inputs, not generalization to new language or people.

## Performance

| Population | Method | Eligible | Median ms | p95 ms |
|---:|---|---:|---:|---:|
| 120 | A | 107 | 0.934 | 2.090 |
| 120 | B | 107 | 1.847 | 2.204 |
| 120 | C1 | 107 | 1.271 | 1.897 |
| 120 | C2 | 107 | 0.956 | 1.780 |
| 1000 | A | 905 | 11.177 | 14.696 |
| 1000 | B | 905 | 12.168 | 13.672 |
| 1000 | C1 | 905 | 10.523 | 10.956 |
| 1000 | C2 | 905 | 9.711 | 16.083 |
| 10000 | A | 9060 | 149.643 | 238.252 |
| 10000 | B | 9060 | 149.978 | 193.085 |
| 10000 | C1 | 9060 | 161.812 | 208.678 |
| 10000 | C2 | 9060 | 144.604 | 197.875 |

These are in-memory eligibility, scoring and sorting timings with precomputed text signals on three candidates. See PERFORMANCE_BENCHMARKS.md for separate model costs. No full 10,000-candidate pair inference or database timing is implied.

## Failure review

40 grade-0 cases outranked the grade-2 case across the held-out and stress groups on the first seed. See FAILURE_CASES.md and ANOMALIES.md for inputs and scores.

## Engineering recommendation

Keep structured reciprocal eligibility and scoring as the default. Evaluate B as a bounded opt-in signal. Test C selectively on ambiguous or close pairs before using it in the online feed. Review contradiction false positives and false negatives separately. These synthetic labels do not measure romantic outcomes.

## Run status

All configured model stages completed.

Dataset SHA-256: ad38020a8de0546e35bb214665756ce636b1cfabcfb9c7a0f9d7429a50759d76. CPU: AMD Ryzen 5 7530U with Radeon Graphics         . Model revisions, batch size, timing samples, per-query scores and weight sweep are in the run JSON.
