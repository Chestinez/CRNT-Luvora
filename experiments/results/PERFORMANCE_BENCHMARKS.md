# Performance

Run 5d30f9b1-5ae2-416e-96b6-c3e0f2712912.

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

Model initialization ms: {"embedding":335.24029999999993,"cross":222.56139999999994,"nli":2263.9882}. This can include first-time download.

| Model | Workload | Bypassed cache | Inputs | Unique inferred | Cache hits | Batches | ms |
|---|---|---|---:|---:|---:|---:|---:|
| embedding | challenge | false | 238 | 119 | 0 | 15 | 1085.276 |
| cross | challenge | false | 119 | 80 | 0 | 10 | 695.717 |
| nli | challenge | false | 90 | 57 | 0 | 8 | 1764.858 |
| embedding | challenge | true | 238 | 119 | 0 | 15 | 724.752 |
| cross | challenge | true | 119 | 80 | 0 | 10 | 706.235 |
| nli | challenge | true | 90 | 57 | 0 | 8 | 1807.371 |
| embedding | challenge | true | 238 | 119 | 0 | 15 | 790.456 |
| cross | challenge | true | 119 | 80 | 0 | 10 | 728.274 |
| nli | challenge | true | 90 | 57 | 0 | 8 | 1780.268 |
| cross | warm sample | true | 24 | 16 | 0 | 2 | 87.966 |
| cross | warm sample | true | 24 | 16 | 0 | 2 | 77.571 |
| cross | warm sample | true | 24 | 16 | 0 | 2 | 75.197 |
| cross | warm sample | true | 24 | 16 | 0 | 2 | 79.637 |
| cross | warm sample | true | 24 | 16 | 0 | 2 | 87.423 |
| cross | challenge | false | 119 | 0 | 119 | 0 | 0.000 |
| cross | 119 text candidates, both directions | true | 238 | 238 | 0 | 30 | 2248.428 |
| cross | 10 text candidates, both directions | true | 20 | 20 | 0 | 3 | 150.753 |
