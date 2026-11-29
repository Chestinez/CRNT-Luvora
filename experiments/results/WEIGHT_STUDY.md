# Luvora semantic weighting follow-up

Frozen source run `5d30f9b1-5ae2-416e-96b6-c3e0f2712912`. Fixture SHA-256 `ad38020a8de0546e35bb214665756ce636b1cfabcfb9c7a0f9d7429a50759d76`. Seeds 42, 100, 2026, 7341, 9999. ONNX revisions and all per-candidate scores/ranks are in WEIGHT_STUDY.json.

## Original paraphrase rankings

Seed 42, original B at 80/20. S and H are structured and hybrid directional scores. Text scores are original cosine values. Structured mutual is the harmonic mean of S → and S ←. Rank is over the complete eligible pool. Grade judges the forward text only.

### talk

Viewer wanted “I value someone who listens without interrupting.”

| Candidate text | Grade | S → | S ← | Structured mutual | Text → | Text ← | H → | H ← | Mutual | Coverage | Rank |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| I enjoy debating issues in the news. | 0 | 0.708 | 0.892 | 0.790 | 0.295 | 0.666 | 0.625 | 0.847 | 0.720 | 1.000 | 89 |
| I try to give people space to speak, though I get carried away in debates. | 1 | 0.639 | 0.840 | 0.726 | 0.370 | 0.666 | 0.585 | 0.806 | 0.678 | 1.000 | 106 |
| I let people finish what they are saying before I respond. | 2 | 0.761 | 0.644 | 0.698 | 0.432 | 0.666 | 0.696 | 0.649 | 0.671 | 1.000 | 107 |

Grade 2 vs grade 0. Forward margin 0.070 = 0.043 structured + 0.027 text. Reverse margin -0.198 comes entirely from structured fit because reverse text is shared. Reciprocal margin -0.048, arithmetic margin -0.064. The reverse structured deficit overturns the forward lead.
Reverse weighted feature margins — sociability -0.118, communication -0.115, planning 0.035.

Grade 2 vs grade 1. Forward margin 0.110 = 0.098 structured + 0.012 text. Reverse margin -0.157 comes entirely from structured fit because reverse text is shared. Reciprocal margin -0.007, arithmetic margin -0.023. The reverse structured deficit overturns the forward lead.
Reverse weighted feature margins — sociability -0.136, communication -0.050, planning 0.029.

### quiet

Viewer wanted “I want slow weekends at home.”

| Candidate text | Grade | S → | S ← | Structured mutual | Text → | Text ← | H → | H ← | Mutual | Coverage | Rank |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| My weekends are packed with competitive sports and community events. | 0 | 0.708 | 0.892 | 0.790 | 0.539 | 0.724 | 0.674 | 0.859 | 0.755 | 1.000 | 69 |
| I spend one weekend day at home and the other out with friends. | 1 | 0.639 | 0.840 | 0.726 | 0.541 | 0.724 | 0.619 | 0.817 | 0.705 | 1.000 | 100 |
| My ideal Saturday is a book on the sofa with nowhere I need to be. | 2 | 0.761 | 0.644 | 0.698 | 0.402 | 0.724 | 0.690 | 0.660 | 0.675 | 1.000 | 107 |

Grade 2 vs grade 0. Forward margin 0.015 = 0.043 structured + -0.027 text. Reverse margin -0.198 comes entirely from structured fit because reverse text is shared. Reciprocal margin -0.081, arithmetic margin -0.091. The reverse structured deficit overturns the forward lead.
Reverse weighted feature margins — sociability -0.118, communication -0.115, planning 0.035.

Grade 2 vs grade 1. Forward margin 0.070 = 0.098 structured + -0.028 text. Reverse margin -0.157 comes entirely from structured fit because reverse text is shared. Reciprocal margin -0.030, arithmetic margin -0.043. The reverse structured deficit overturns the forward lead.
Reverse weighted feature margins — sociability -0.136, communication -0.050, planning 0.029.

### privacy

Viewer wanted “I want someone who values digital privacy.”

| Candidate text | Grade | S → | S ← | Structured mutual | Text → | Text ← | H → | H ← | Mutual | Coverage | Rank |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| I use my phone to keep a calendar. | 0 | 0.708 | 0.892 | 0.790 | 0.220 | 0.766 | 0.610 | 0.867 | 0.717 | 1.000 | 92 |
| I turn off tracking and ask permission before posting anyone online. | 2 | 0.761 | 0.644 | 0.698 | 0.411 | 0.766 | 0.691 | 0.669 | 0.680 | 1.000 | 106 |
| I avoid tracking but sometimes share group photos without asking. | 1 | 0.639 | 0.840 | 0.726 | 0.293 | 0.766 | 0.570 | 0.826 | 0.674 | 1.000 | 107 |

Grade 2 vs grade 0. Forward margin 0.081 = 0.043 structured + 0.038 text. Reverse margin -0.198 comes entirely from structured fit because reverse text is shared. Reciprocal margin -0.037, arithmetic margin -0.059. The reverse structured deficit overturns the forward lead.
Reverse weighted feature margins — sociability -0.118, communication -0.115, planning 0.035.

Grade 2 vs grade 1. Forward margin 0.122 = 0.098 structured + 0.024 text. Reverse margin -0.157 comes entirely from structured fit because reverse text is shared. Reciprocal margin 0.006, arithmetic margin -0.018. The forward lead survives the reverse deficit.
Reverse weighted feature margins — sociability -0.136, communication -0.050, planning 0.029.

## Evaluation and scaling

Directional grades judge only the stated forward behavior. The identical forward descriptions in complement and reverse are ties even though the reciprocal labels differ. The two-way metric is restricted to complement and reverse in held-out, and few in stress. Each uses two profiles with identical structured scores and independently judged agreement in both text directions. Other examples lack an independently justified whole-match ordering. Reverse grades and all overlays are in weight-labels.js.

All methods share the original eligibility pool and frozen cosine outputs. Null scores remain visible in the study data with an unavailable rank. At global 100%, unlabelled distractors without text are unscored, so full-pool rank jumps at that endpoint are not like-for-like.

Original uses clamped cosine. Scaled linearly maps the development forward cosine anchors 0.330 and 0.692 to 0 and 1, clipping outside. The same map applies to both directions. This is a bounded score transform, with no probability interpretation. The weights are fixed before held-out evaluation.

Category shares the existing feature slot where the text plausibly overlaps communication, planning, sociability, interests, or commitment. At a 20% setting the communication slot stays 20% of the overall score, with 4% given to text. Independent categories use the global blend. Budget is the global blend with that same effective text weight on overlap cases, isolating the effect of where the weight came from.

## Full sweep

Cells show mean tie-aware judged nDCG ± sample SD across seeds. Tied scores receive the expected gain across tied positions. The held-out reciprocal column uses two controlled queries per seed. The arithmetic mean is a diagnostic using the same directional scores. Seeds vary structured traits, while the text labels are shared.

| Method | Weight | Dev forward | Test forward | Test reciprocal | Test arithmetic | Stress forward | Stress reciprocal | Test scorable / eligible |
|---|---:|---|---|---|---|---|---|---:|
| original | 0% | 0.897 ± 0.092 | 0.919 ± 0.078 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.897 ± 0.092 | 0.815 ± 0.000 | 6420/6420 |
| original | 10% | 0.897 ± 0.092 | 0.914 ± 0.074 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.901 ± 0.095 | 1.000 ± 0.000 | 6420/6420 |
| original | 20% | 0.899 ± 0.093 | 0.869 ± 0.072 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| original | 30% | 0.896 ± 0.092 | 0.830 ± 0.049 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| original | 50% | 0.903 ± 0.051 | 0.822 ± 0.037 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.941 ± 0.056 | 1.000 ± 0.000 | 6420/6420 |
| original | 70% | 0.922 ± 0.026 | 0.827 ± 0.011 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.921 ± 0.056 | 1.000 ± 0.000 | 6420/6420 |
| original | 100% | 0.940 ± 0.000 | 0.832 ± 0.000 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.728 ± 0.000 | 1.000 ± 0.000 | 180/6420 |
| scaled | 0% | 0.897 ± 0.092 | 0.919 ± 0.078 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.897 ± 0.092 | 0.815 ± 0.000 | 6420/6420 |
| scaled | 10% | 0.899 ± 0.093 | 0.858 ± 0.065 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| scaled | 20% | 0.898 ± 0.075 | 0.831 ± 0.051 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.928 ± 0.082 | 1.000 ± 0.000 | 6420/6420 |
| scaled | 30% | 0.903 ± 0.051 | 0.831 ± 0.041 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.941 ± 0.056 | 1.000 ± 0.000 | 6420/6420 |
| scaled | 50% | 0.900 ± 0.056 | 0.818 ± 0.015 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.921 ± 0.056 | 1.000 ± 0.000 | 6420/6420 |
| scaled | 70% | 0.910 ± 0.045 | 0.825 ± 0.006 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.880 ± 0.000 | 1.000 ± 0.000 | 6420/6420 |
| scaled | 100% | 0.915 ± 0.000 | 0.830 ± 0.000 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.804 ± 0.000 | 1.000 ± 0.000 | 180/6420 |
| category | 0% | 0.897 ± 0.092 | 0.919 ± 0.078 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.897 ± 0.092 | 0.815 ± 0.000 | 6420/6420 |
| category | 10% | 0.899 ± 0.093 | 0.877 ± 0.072 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| category | 20% | 0.888 ± 0.086 | 0.846 ± 0.057 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| category | 30% | 0.883 ± 0.079 | 0.835 ± 0.037 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| category | 50% | 0.883 ± 0.079 | 0.817 ± 0.021 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.888 ± 0.093 | 1.000 ± 0.000 | 6420/6420 |
| category | 70% | 0.893 ± 0.067 | 0.817 ± 0.009 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.847 ± 0.046 | 1.000 ± 0.000 | 6420/6420 |
| category | 100% | 0.898 ± 0.023 | 0.822 ± 0.014 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.847 ± 0.046 | 1.000 ± 0.000 | 2260/6420 |
| budget | 0% | 0.897 ± 0.092 | 0.919 ± 0.078 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.897 ± 0.092 | 0.815 ± 0.000 | 6420/6420 |
| budget | 10% | 0.899 ± 0.093 | 0.877 ± 0.072 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| budget | 20% | 0.888 ± 0.086 | 0.844 ± 0.060 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| budget | 30% | 0.883 ± 0.079 | 0.840 ± 0.043 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.908 ± 0.101 | 1.000 ± 0.000 | 6420/6420 |
| budget | 50% | 0.883 ± 0.079 | 0.817 ± 0.021 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.888 ± 0.093 | 1.000 ± 0.000 | 6420/6420 |
| budget | 70% | 0.893 ± 0.067 | 0.817 ± 0.008 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.847 ± 0.046 | 1.000 ± 0.000 | 6420/6420 |
| budget | 100% | 0.898 ± 0.023 | 0.821 ± 0.014 | 0.815 ± 0.000 | 0.815 ± 0.000 | 0.847 ± 0.046 | 1.000 ± 0.000 | 2260/6420 |

Repeatability: 5600/5600 repeated configurations matched in all ranks and numeric scores. Repeats reran ranking on identical inputs. They reused frozen inference outputs by design.

### Original paraphrase rank trajectories

Full-pool reciprocal rank at each global weight, seed 42. Each cell shows grades 2 / 1 / 0 in that order.

| Challenge | Scaling | 0% | 10% | 20% | 30% | 50% | 70% | 100% |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| talk | original | 104 / 86 / 51 | 106 / 101 / 70 | 107 / 106 / 89 | 106 / 107 / 104 | 105 / 107 / 106 | 105 / 106 / 107 | 1 / 2 / 3 |
| talk | scaled | 104 / 86 / 51 | 105 / 104 / 77 | 105 / 107 / 103 | 105 / 107 / 106 | 105 / 106 / 107 | 105 / 106 / 107 | 1 / 2 / 3 |
| quiet | original | 104 / 86 / 51 | 106 / 93 / 60 | 107 / 100 / 69 | 107 / 104 / 79 | 107 / 106 / 99 | 107 / 106 / 105 | 3 / 1 / 2 |
| quiet | scaled | 104 / 86 / 51 | 105 / 85 / 51 | 107 / 84 / 55 | 107 / 83 / 57 | 107 / 83 / 65 | 107 / 81 / 70 | 3 / 1 / 2 |
| privacy | original | 104 / 86 / 51 | 105 / 102 / 70 | 106 / 107 / 92 | 106 / 107 / 105 | 105 / 107 / 106 | 105 / 106 / 107 | 1 / 2 / 3 |
| privacy | scaled | 104 / 86 / 51 | 104 / 106 / 75 | 105 / 107 / 102 | 105 / 107 / 106 | 105 / 107 / 106 | 105 / 107 / 106 | 1 / 3 / 2 |

### Where the reverse text signal fails

Seed 42, pure original cosine. These comparisons hold the structured scores fixed. The two held-out pairs have identical forward text within each pair.
- complement (test) — aligned and conflicting reverse cosine 0.538 vs 0.510. Mutual score 0.447 vs 0.437.
- reverse (test) — aligned and conflicting reverse cosine 0.536 vs 0.661. Mutual score 0.567 vs 0.630.
- few (stress) — aligned and conflicting reverse cosine 0.571 vs 0.280. Mutual score 0.506 vs 0.353.

## Development choices and held-out failures

For each strategy, choose the smallest weight within 0.02 mean forward nDCG of the best development setting. This is a descriptive development selection on four queries. There are no development queries with independent reciprocal labels, so no reciprocal weight is fitted. Candidate data below are held-out only.

### original at 70%

Dev 0.922. Held-out forward by seed 0.835, 0.832, 0.835, 0.825, 0.808. Reciprocal by seed 0.815, 0.815, 0.815, 0.815, 0.815. Forward W/T/L 87/0/63. Reciprocal W/T/L 5/0/5.
- forward, quiet-1 vs quiet-2 — 0.510 vs 0.590, ranks 107 and 105.
- forward, dogs-1 vs dogs-2 — 0.630 vs 0.715, ranks 103 and 85.
- forward, children-1 vs children-2 — 0.599 vs 0.672, ranks 107 and 94.
- forward, tradeoffs-1 vs tradeoffs-2 — 0.506 vs 0.661, ranks 107 and 97.
- reciprocal, reverse-1 vs reverse-2 — 0.606 vs 0.653, ranks 106 and 105.

### scaled at 0%

Dev 0.897. Held-out forward by seed 0.976, 0.976, 0.976, 0.834, 0.834. Reciprocal by seed 0.815, 0.815, 0.815, 0.815, 0.815. Forward W/T/L 102/0/48. Reciprocal W/T/L 0/10/0.
- No grade-2 vs grade-0 forward inversions or ties on the first seed.
- reciprocal, complement-1 vs complement-2 — 0.698 vs 0.698, ranks 103 and 104.
- reciprocal, reverse-1 vs reverse-2 — 0.698 vs 0.698, ranks 103 and 104.

### category at 0%

Dev 0.897. Held-out forward by seed 0.976, 0.976, 0.976, 0.834, 0.834. Reciprocal by seed 0.815, 0.815, 0.815, 0.815, 0.815. Forward W/T/L 102/0/48. Reciprocal W/T/L 0/10/0.
- No grade-2 vs grade-0 forward inversions or ties on the first seed.
- reciprocal, complement-1 vs complement-2 — 0.698 vs 0.698, ranks 103 and 104.
- reciprocal, reverse-1 vs reverse-2 — 0.698 vs 0.698, ranks 103 and 104.

### budget at 0%

Dev 0.897. Held-out forward by seed 0.976, 0.976, 0.976, 0.834, 0.834. Reciprocal by seed 0.815, 0.815, 0.815, 0.815, 0.815. Forward W/T/L 102/0/48. Reciprocal W/T/L 0/10/0.
- No grade-2 vs grade-0 forward inversions or ties on the first seed.
- reciprocal, complement-1 vs complement-2 — 0.698 vs 0.698, ranks 103 and 104.
- reciprocal, reverse-1 vs reverse-2 — 0.698 vs 0.698, ranks 103 and 104.

## Overlap and influence

In the controlled duplication check, one shared preference moves from 0.4 to 0.8 in both encodings while everything else stays fixed. Its score impact is 0.144 in the global 80/20 blend, 0.080 inside the existing slot, and 0.093 in the budget control. This measures possible amplification when the signals duplicate. It does not estimate redundancy on real users.

| 20% method, held-out overlap cases | Forward nDCG | Reciprocal nDCG |
|---|---|---|
| Structured (0%) | 0.930 ± 0.071 | 0.815 ± 0.000 |
| original | 0.873 ± 0.044 | 1.000 ± 0.000 |
| scaled | 0.870 ± 0.042 | 1.000 ± 0.000 |
| category | 0.915 ± 0.065 | 1.000 ± 0.000 |
| budget | 0.909 ± 0.072 | 1.000 ± 0.000 |

## Timings

Offline embedding generation took 2025.2 ms for 240 distinct descriptions. Model load time is separate and recorded in JSON. The online simulation uses 107 eligible profiles with dense synthetic text, real in-memory vector comparisons, and the existing Cross-Encoder. Five samples per method after warmup. C is C1 without NLI. The timed path includes filtering and sorting, with no HTTP or database round trip.

| Method | Median ms | p95 ms | Inferred pairs/request | Cache hits/request |
|---|---:|---:|---:|---:|
| A | 2.7 | 5.1 | 0 | 0 |
| B | 3.3 | 5.7 | 0 | 0 |
| C cached | 7.3 | 7.9 | 0 | 214 |
| C uncached | 2622.3 | 2709.8 | 214 | 0 |

Cached and uncached C order matched in 10/10 samples. With five samples p95 is the observed maximum.

## Recommendation

The original headline conflated forward labels with mutual rankings. Within the three paraphrase cases, the reverse structured gap drives the reversals, and the quiet-weekend cosine adds a real language error. Replacing harmonic with arithmetic does not fix the grade-2 versus grade-0 ordering in these examples. The controlled two-way cases expose a separate reverse cosine error, so raising the text weight alone is insufficient.

Retain the structured baseline and collect new independently judged directional and two-way cases before changing the default. The category blend bounds duplicated evidence, but the near match with the budget control makes a smaller text budget a plausible explanation for most of its ranking difference. Treat pure semantic weight as an ablation because it leaves profiles without text unscored. Use selective Cross-Encoder inference only where its measured gains justify uncached cost. A synthetic match label describes the fixture and cannot establish real dating outcomes.
