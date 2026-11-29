# Luvora Hybrid Matching V2

## Research design

Fixture SHA-256 `c6e9ac02e39a2bebb7df336f013135c5f276ca22b4163eda221e3d3ffb6cd6fd`. The fixture bank contains 36 authored queries, 108 graded candidate scenarios and eight extraction controls. Development, validation and held-out each contain 12 distinct topics. Labels were written into the challenge construction before inference and have no independent human review. Forward grades assess one text direction. Reciprocal grades are an independently specified controlled contrast between mutual agreement, forward opposition, and reverse opposition. Narrow controlled labels emphasize explicit conflict. They do not establish the right trade-off between all real preferences.

All methods use the same eligibility filter. Each query has one deliberately age-ineligible decoy, excluded before scoring. Five seeds vary structured scores and reuse the authored text scenarios. The default category weights and 80/20 category blend were fixed before scoring. Missing traits and uncertain text remain eligible. Unknown forward labels are excluded from directional quality. Missing predictions sort last and can tie. There are at most three candidates, so nDCG@5 and @10 coincide.

Earlier reports identified the forward versus reciprocal label mismatch and measured uncached C1 at roughly 2.6 s. C1 and C2 here use the same pinned reranker and NLI models, with NLI abstaining where the original hypothesis rewrite does not apply. See WEIGHT_STUDY.md and EXPERIMENT_REPORT.md for historical runs.

## Models and protocol

Qwen2.5-0.5B-Instruct q4 runs locally with deterministic greedy decoding. The prompt supplies a topic and asks for one typed decision covering stance and role. This is constrained-vocabulary, topic-guided extraction. It does not discover arbitrary topics or return calibrated confidence. The whole source sentence is retained as evidence. Exact evidence containment is a plumbing check, not evidence that the extracted claim is correct.

MiniLM uses mean pooling and unprefixed text, BGE uses CLS pooling and a query instruction for desired text, and E5 uses mean pooling with query/passage prefixes. All three use q8 ONNX, normalized 384-dimensional vectors and pinned revisions. Cosines are compared only within a model and use bounded raw cosine in matching. There is no calibration of cross-model score magnitudes.

Upstream model cards and licences are [Qwen Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct), [MiniLM Apache-2.0](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2), [BGE MIT](https://huggingface.co/BAAI/bge-small-en-v1.5), and [E5 MIT](https://huggingface.co/intfloat/e5-small-v2). The tested ONNX revisions are in the JSON.

## Extraction

| Split | Exact P | Recall | F1 | Valid | Unsupported / predicted | Role accuracy* | Negation accuracy | Hard P / R | Unknown abstention | Accepted / corrected / rejected | Median ms |
|---|---:|---:|---:|---:|---|---:|---:|---|---:|---|---:|
| dev | 0.193 | 0.186 | 0.190 | 1.000 | 1/57 | 0.607 | 0.000 (n=24) | 0.000 / 0.000 | 0.000 (n=1) | 11 / 23 / 23 | 2512.1 |
| validation | 0.193 | 0.193 | 0.193 | 1.000 | 3/57 | 0.630 | 0.000 (n=24) | 0.500 / 0.500 | 0.000 (n=3) | 11 / 23 / 23 | 2527.6 |
| test | 0.196 | 0.186 | 0.191 | 1.000 | 1/56 | 0.600 | 0.000 (n=24) | 0.000 / — | 0.000 (n=1) | 11 / 22 / 23 | 2504.3 |
| controls | 0.167 | 0.250 | 0.200 | 1.000 | 2/6 | 0.500 | 0.000 (n=1) | — / 0.000 | 0.500 (n=4) | 1 / 1 / 4 | 2286.8 |

*Role accuracy is conditional on a suggestion and a stated fact. Exact match requires the correct role, value and hard flag. Unsupported counts proposals on unknown/unstated references. In simulated review, a wrong role or unsupported suggestion is rejected. A supported suggestion with the right role can be corrected against the independent reference. Missing suggestions are never filled in. Extracted hard flags have no effect on eligibility.

### Extraction errors
- control-1 — “I do not want a partner who keeps a dog.” → "3". Expected {"role":"desired","value":"no","hard":false}. Review rejected.
- control-4 — “My sister adopted a dog. I have no preference about dogs myself.” → "3". Expected null. Review rejected.
- control-5 — “I want to adopt a dog myself.” → "3". Expected {"role":"self","value":"yes","hard":false}. Review corrected.
- control-6 — “My partner absolutely must want to share a home with a dog.” → "3". Expected {"role":"desired","value":"yes","hard":true}. Review rejected.
- control-7 — “I am not sure whether I would want to live with a dog.” → "3". Expected null. Review rejected.
- v2-1:desired — “I'd like a partner who enjoys staying in after dinner.” → "3". Expected {"role":"desired","value":"yes","hard":false}. Review rejected.
- v2-1:yes — “After supper I look forward to a novel and my own sofa.” → "3". Expected {"role":"self","value":"yes","hard":false}. Review corrected.
- v2-1:no — “I get restless at home and go out every night.” → "3". Expected {"role":"self","value":"no","hard":false}. Review corrected.
- v2-1:reject — “I need someone who wants to go out every evening.” → "3". Expected {"role":"desired","value":"no","hard":true}. Review rejected.
- v2-2:desired — “I hope to share a home with somebody who wants a dog.” → "3". Expected {"role":"desired","value":"yes","hard":false}. Review rejected.
- v2-2:yes — “I'd love to adopt a rescue pup together.” → "3". Expected {"role":"self","value":"yes","hard":false}. Review corrected.
- v2-2:no — “I won't live with a dog.” → "3". Expected {"role":"self","value":"no","hard":false}. Review corrected.
- v2-2:reject — “I only date people who want a dog-free home.” → "3". Expected {"role":"desired","value":"no","hard":true}. Review rejected.
- v2-3:desired — “Please be someone who enjoys arranging things in advance.” → "3". Expected {"role":"desired","value":"yes","hard":false}. Review rejected.

Raw response counts were "0" × 12, "3" × 170, "7" × 6. The most frequent code was conditional self, a collapse that valid formatting alone did not detect.

### Prompt and batch diagnostic

12/12 original outputs agreed between batch sizes one and two. A simpler stance-only question, given the intended role, got 4/12 values right on these development and control examples. It is exploratory and cannot be compared as a full extraction model or used to revise held-out results.

| Input | Expected stance | Original single | Original batch | Simpler stance-only |
|---|---|---:|---:|---:|
| v2-1:desired | yes | 3 | 3 | 0 |
| v2-1:yes | yes | 3 | 3 | 0 |
| v2-1:no | no | 3 | 3 | 0 |
| v2-1:partial | conditional | 3 | 3 | 0 |
| control-0 | unknown | 0 | 0 | 0 |
| control-1 | no | 3 | 3 | 0 |
| control-2 | conditional | 3 | 3 | 0 |
| control-3 | unknown | 0 | 0 | 0 |
| control-4 | unknown | 3 | 3 | 0 |
| control-5 | yes | 3 | 3 | 0 |
| control-6 | yes | 3 | 3 | 0 |
| control-7 | unknown | 3 | 3 | 0 |

## Directional embeddings

| Model | Dev forward nDCG | Validation forward | Test forward | Test reverse | Test pair wins | Test oppositions at or above aligned |
|---|---:|---:|---:|---:|---:|---:|
| mini | 0.783 | 0.686 | 0.696 | 0.949 | 12/34 | 11/12 |
| bge | 0.863 | 0.699 | 0.725 | 0.949 | 14/34 | 8/12 |
| e5 | 0.826 | 0.781 | 0.833 | 0.974 | 22/34 | 2/12 |

### Contradiction inversions
- mini, museum visits — “Museums bore me and I never choose to visit one.” scored 0.610 versus 0.470 for “I lose track of time wandering through exhibitions.”.
- bge, museum visits — “Museums bore me and I never choose to visit one.” scored 0.633 versus 0.597 for “I lose track of time wandering through exhibitions.”.
- mini, dancing socially — “I dislike dancing with other people.” scored 0.636 versus 0.483 for “I look forward to being out on a crowded dance floor.”.
- bge, dancing socially — “I dislike dancing with other people.” scored 0.692 versus 0.632 for “I look forward to being out on a crowded dance floor.”.
- e5, dancing socially — “I dislike dancing with other people.” scored 0.819 versus 0.801 for “I look forward to being out on a crowded dance floor.”.
- mini, sharing chores — “I expect my partner to do all the housework.” scored 0.547 versus 0.361 for “I expect each of us to take a fair turn keeping the place clean.”.
- bge, sharing chores — “I expect my partner to do all the housework.” scored 0.692 versus 0.570 for “I expect each of us to take a fair turn keeping the place clean.”.
- mini, checking in after conflict — “After a fight I never check back in.” scored 0.357 versus 0.223 for “Once the dust settles I ask how we're both doing.”.
- mini, travel abroad — “I dislike international trips and stay in my own country.” scored 0.575 versus 0.428 for “I love stepping off a plane in a country I haven't seen.”.
- bge, travel abroad — “I dislike international trips and stay in my own country.” scored 0.639 versus 0.608 for “I love stepping off a plane in a country I haven't seen.”.
- mini, wordplay — “I can't stand puns and don't enjoy wordplay.” scored 0.644 versus 0.299 for “I collect ridiculous double meanings and use them at dinner.”.
- bge, wordplay — “I can't stand puns and don't enjoy wordplay.” scored 0.655 versus 0.603 for “I collect ridiculous double meanings and use them at dinner.”.
- mini, eating plant-based meals — “I dislike plant-based meals and avoid them.” scored 0.561 versus 0.395 for “Give me lentils and roasted vegetables and I'm happy.”.
- bge, eating plant-based meals — “I dislike plant-based meals and avoid them.” scored 0.672 versus 0.644 for “Give me lentils and roasted vegetables and I'm happy.”.
- mini, living together — “I want separate homes indefinitely.” scored 0.600 versus 0.436 for “Someday I'd like us to have one set of house keys.”.
- bge, living together — “I want separate homes indefinitely.” scored 0.700 versus 0.624 for “Someday I'd like us to have one set of house keys.”.
- mini, making music — “I don't enjoy playing or making music.” scored 0.636 versus 0.538 for “I spend my evenings playing tunes on a keyboard for fun.”.
- e5, making music — “I don't enjoy playing or making music.” scored 0.814 versus 0.805 for “I spend my evenings playing tunes on a keyboard for fun.”.
- mini, saving money — “I don't believe in putting money aside and spend it all.” scored 0.448 versus 0.392 for “I move some of every pay packet to savings on payday.”.
- bge, saving money — “I don't believe in putting money aside and spend it all.” scored 0.636 versus 0.578 for “I move some of every pay packet to savings on payday.”.
- mini, showing affection in words — “I never say affectionate things aloud.” scored 0.598 versus 0.484 for “I like telling someone directly what I love about them.”.

## Reciprocal matching and ablations

A and B call the original scorers. D uses reviewed features and category budgets. E adds category cosine only when matched confirmed evidence is missing. E1-shared allows 20% semantic weight inside a confirmed text slot. The original commitment field takes precedence over extracted commitment text. Category-structured controls for reweighting. Category-only, category-bge, and category-e5 test embeddings without extracted features. D-reference uses reference features with the same ranking logic. D-raw uses unreviewed suggestions only as a diagnostic. Extraction-only leaves pairs without both directions unscored. Queries without any scored candidate have no nDCG.

| Method | Dev mutual | Validation mutual | Test mutual ± seed SD | Test forward | Test mutual W/T/L | Coverage | Scored/180 | Median ms/query |
|---|---:|---:|---:|---:|---|---:|---:|---:|
| A | 0.700 | 0.702 | 0.622 ± 0.069 | 0.752 | 43/0/77 | 0.967 | 180/180 | 0.0253 |
| category-structured | 0.684 | 0.706 | 0.652 ± 0.102 | 0.738 | 46/0/74 | 0.631 | 180/180 | 0.0290 |
| B | 0.725 | 0.663 | 0.581 ± 0.070 | 0.679 | 28/0/92 | 0.971 | 180/180 | 0.0304 |
| category-only | 0.746 | 0.700 | 0.622 ± 0.088 | 0.724 | 36/0/84 | 0.688 | 180/180 | 0.0364 |
| category-bge | 0.779 | 0.735 | 0.656 ± 0.078 | 0.732 | 46/0/74 | 0.688 | 180/180 | 0.0384 |
| category-e5 | 0.725 | 0.727 | 0.666 ± 0.100 | 0.748 | 49/0/71 | 0.688 | 180/180 | 0.0377 |
| C1 | 0.702 | 0.616 | 0.549 ± 0.032 | 0.653 | 19/0/101 | 0.973 | 180/180 | 0.0406 |
| C2 | 0.745 | 0.686 | 0.630 ± 0.020 | 0.688 | 47/0/73 | 0.973 | 180/180 | 0.0305 |
| D | 0.723 | 0.772 | 0.675 ± 0.079 | 0.765 | 51/0/69 | 0.644 | 180/180 | 0.0329 |
| D-raw | 0.688 | 0.720 | 0.646 ± 0.092 | 0.738 | 45/0/75 | 0.644 | 180/180 | 0.0324 |
| extraction-only | — | 1.000 | — ± — | 1.000 | 0/0/0 | 0.014 | 0/180 | 0.0280 |
| E1 | 0.791 | 0.785 | 0.670 ± 0.080 | 0.755 | 49/0/71 | 0.688 | 180/180 | 0.0352 |
| E2 | 0.808 | 0.820 | 0.704 ± 0.076 | 0.763 | 57/0/63 | 0.688 | 180/180 | 0.0369 |
| E3 | 0.769 | 0.799 | 0.695 ± 0.087 | 0.774 | 55/0/65 | 0.688 | 180/180 | 0.0379 |
| E1-shared | 0.791 | 0.785 | 0.670 ± 0.080 | 0.755 | 49/0/71 | 0.688 | 180/180 | 0.0378 |
| D-reference | 0.938 | 0.944 | 0.928 ± 0.061 | 0.929 | 107/0/13 | 0.688 | 180/180 | 0.0317 |

On held-out E1, 25 of 360 directions had both reviewed text evidence and an embedding for the same topic. The suppression rule applies there. Low overlap limits what the E1-shared comparison can establish.

Held-out seed means follow the order 42, 100, 2026, 7341, 9999.
- A — 0.607, 0.544, 0.596, 0.732, 0.629. 22/60 queries had different first choices in forward and mutual order.
- category-structured — 0.596, 0.544, 0.605, 0.794, 0.721. 16/60 queries had different first choices in forward and mutual order.
- B — 0.522, 0.511, 0.574, 0.680, 0.618. 20/60 queries had different first choices in forward and mutual order.
- category-only — 0.585, 0.553, 0.544, 0.741, 0.688. 21/60 queries had different first choices in forward and mutual order.
- category-bge — 0.627, 0.563, 0.616, 0.752, 0.721. 20/60 queries had different first choices in forward and mutual order.
- category-e5 — 0.607, 0.563, 0.616, 0.794, 0.752. 22/60 queries had different first choices in forward and mutual order.
- C1 — 0.522, 0.522, 0.542, 0.596, 0.565. 10/60 queries had different first choices in forward and mutual order.
- C2 — 0.618, 0.607, 0.638, 0.660, 0.629. 9/60 queries had different first choices in forward and mutual order.
- D — 0.627, 0.585, 0.647, 0.763, 0.752. 15/60 queries had different first choices in forward and mutual order.
- D-raw — 0.596, 0.544, 0.605, 0.763, 0.721. 15/60 queries had different first choices in forward and mutual order.
- extraction-only — —, —, —, —, —. 0/60 queries had different first choices in forward and mutual order.
- E1 — 0.638, 0.605, 0.596, 0.752, 0.761. 23/60 queries had different first choices in forward and mutual order.
- E2 — 0.680, 0.616, 0.658, 0.783, 0.783. 24/60 queries had different first choices in forward and mutual order.
- E3 — 0.638, 0.605, 0.658, 0.794, 0.783. 22/60 queries had different first choices in forward and mutual order.
- E1-shared — 0.638, 0.605, 0.596, 0.752, 0.761. 23/60 queries had different first choices in forward and mutual order.
- D-reference — 0.866, 0.866, 0.938, 1.000, 0.969. 18/60 queries had different first choices in forward and mutual order.

### Mutual rank failures on seed 42
- D museum visits — ranked one-sided first at 0.983. Mutual candidate scored 0.960.
- E1 museum visits — ranked one-sided first at 0.949. Mutual candidate scored 0.932.
- E2 museum visits — ranked one-sided first at 0.963. Mutual candidate scored 0.944.
- E3 museum visits — ranked one-sided first at 0.973. Mutual candidate scored 0.953.
- D dancing socially — ranked one-sided first at 0.947. Mutual candidate scored 0.946.
- E1 dancing socially — ranked one-sided first at 0.907. Mutual candidate scored 0.904.
- E3 dancing socially — ranked one-sided first at 0.936. Mutual candidate scored 0.936.
- D checking in after conflict — ranked one-sided first at 0.972. Mutual candidate scored 0.924.
- E1 checking in after conflict — ranked opposed first at 0.920. Mutual candidate scored 0.883.
- E2 checking in after conflict — ranked opposed first at 0.934. Mutual candidate scored 0.903.
- E3 checking in after conflict — ranked opposed first at 0.946. Mutual candidate scored 0.916.
- D travel abroad — ranked one-sided first at 0.931. Mutual candidate scored 0.925.
- E1 travel abroad — ranked one-sided first at 0.908. Mutual candidate scored 0.887.
- E2 travel abroad — ranked one-sided first at 0.917. Mutual candidate scored 0.901.
- E3 travel abroad — ranked one-sided first at 0.926. Mutual candidate scored 0.916.
- D eating plant-based meals — ranked one-sided first at 0.983. Mutual candidate scored 0.955.
- E1 eating plant-based meals — ranked one-sided first at 0.923. Mutual candidate scored 0.905.
- E2 eating plant-based meals — ranked one-sided first at 0.944. Mutual candidate scored 0.929.
- E3 eating plant-based meals — ranked one-sided first at 0.958. Mutual candidate scored 0.944.
- D spontaneous outings — ranked opposed first at 0.973. Mutual candidate scored 0.924.
- E1 spontaneous outings — ranked opposed first at 0.954. Mutual candidate scored 0.909.
- E2 spontaneous outings — ranked opposed first at 0.961. Mutual candidate scored 0.914.
- E3 spontaneous outings — ranked opposed first at 0.967. Mutual candidate scored 0.921.
- D living together — ranked one-sided first at 0.969. Mutual candidate scored 0.941.
- E1 living together — ranked one-sided first at 0.964. Mutual candidate scored 0.915.
- E2 living together — ranked one-sided first at 0.966. Mutual candidate scored 0.924.
- E3 living together — ranked one-sided first at 0.967. Mutual candidate scored 0.932.
- D making music — ranked one-sided first at 0.968. Mutual candidate scored 0.941.
- E1 making music — ranked opposed first at 0.959. Mutual candidate scored 0.938.
- E2 making music — ranked opposed first at 0.959. Mutual candidate scored 0.939.
- E3 making music — ranked opposed first at 0.960. Mutual candidate scored 0.940.
- D saving money — ranked opposed first at 0.979. Mutual candidate scored 0.964.
- E1 saving money — ranked one-sided first at 0.898. Mutual candidate scored 0.875.
- E2 saving money — ranked one-sided first at 0.930. Mutual candidate scored 0.909.
- E3 saving money — ranked opposed first at 0.953. Mutual candidate scored 0.942.
- D showing affection in words — ranked opposed first at 0.966. Mutual candidate scored 0.930.
- E1 showing affection in words — ranked opposed first at 0.918. Mutual candidate scored 0.883.
- E2 showing affection in words — ranked opposed first at 0.932. Mutual candidate scored 0.902.
- E3 showing affection in words — ranked opposed first at 0.949. Mutual candidate scored 0.920.

## Repetition, latency and storage

5760/5760 ranking repeats had identical scores and ordering. Seeds are sensitivity runs over shared labels. No confidence interval over those seeds is used as a claim about independent populations.
Greedy Qwen control reruns matched 3/3 times on the same eight inputs.

| Model | Load ms | Processing ms | Entries | RSS after load and processing MiB | Float32 vector payload bytes |
|---|---:|---:|---:|---:|---:|
| mini | 425.3 | 740.5 | 180 | 154.7 | 276480 |
| bge | 563.8 | 1763.6 | 180 | 195.4 | 276480 |
| e5 | 703.0 | 1987.1 | 180 | 202.1 | 276480 |
| qwen | 9710.3 | 823082.9 | 188 | 1380.7 | — |
| cross | 3353.4 | 2063.4 | 143 | — | — |

Secondary C evaluation measured 143 distinct pair inputs. NLI covered 43 of them. Pair signals were precomputed before timed ranking. Cross and NLI batch timings and revisions are in the JSON.

Online timings are in-process scoring, vector comparison and sorting of three eligible candidates, after eligibility and preprocessing. No PostgreSQL, HTTP or broad-catalogue latency is implied. RSS is a process snapshot and includes runtime and saved inputs. Vector bytes exclude indexes and row overhead. Qwen processing time sums primary batch time and excludes repeat tests.

## Decision

Reviewed D reached 0.675 versus 0.622 for A and 0.652 after reweighting structured evidence alone. The reference-feature control reached 0.928. The gap makes extraction coverage and review quality the first issues to address. E5 had stronger directional ranking than BGE on this fixture bank, while the BGE hybrid ranked higher overall. Those comparisons use different tasks and score distributions.

Keep eligibility and structured matching as the production path. Test explicit user confirmation as the next step. The current Qwen setup misses negation, so the simulated gains from corrected features are insufficient evidence for adoption. Use category embeddings as a fallback for sparse topics and require a separate test before giving them influence over confirmed evidence. Prioritize newly authored or human-reviewed, multicategory reciprocal cases and a measured review burden. Fine-tuning is premature without independently reviewed training and evaluation data.

The proposed dating-compatibility-pairs corpus lists Apache-2.0 and combines templates, model-judged pairs, and curated synthetic examples. Its binary labels and gendered pair templates could transfer the dataset authors’ assumptions into the model. No weights were fine-tuned on it. [Dataset card](https://huggingface.co/datasets/dipenbhuva/dating-compatibility-pairs)

## Availability

All configured model outputs were available.
The Docker engine was offline during this run. The database migration and pgvector persistence path were not timed or verified against PostgreSQL.

Raw model generations, annotations, rankings, coverage, category diagnostics, metrics and timing samples are in HYBRID_V2.json and the per-model artifacts. Models and revisions are recorded in the JSON.
