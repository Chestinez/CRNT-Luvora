# V3 measured performance

| Model | Load ms | Held-out median ms/description | RSS MiB after run |
|---|---:|---:|---:|
| Qwen staged | 9616.9 | 2239.4 | 1078.9 |
| SmolLM2 staged | 26500.1 | 1794.6 | 1086.9 |

## Offline vectors and online scoring

For 32 descriptions, MiniLM took 174.3 ms, BGE 278.2 ms and E5 406.9 ms after model load. A 384-dimensional float32 payload takes 1,536 bytes per vector before SQL storage overhead. Qwen and embedding inference occur outside discovery requests.

| Ranking method | Median in-process ms/query |
|---|---:|
| A | 0.0673 |
| B | 0.0560 |
| C1 | 0.0463 |
| C2 | 0.0442 |
| D-raw | 0.1018 |
| D | 0.1284 |
| D-reference | 0.1516 |
| E2 | 0.1155 |
| E3 | 0.1109 |

## Application HTTP and SQL

| Suite | Request | Samples | Median ms | p95 ms |
|---|---|---:|---:|---:|
| Fast | GET /api/onboarding/personas | 38 | 2.9 | 16.3 |
| Fast | POST /api/onboarding/session | 34 | 3.8 | 6.0 |
| Fast | GET /api/onboarding/state | 156 | 14.8 | 30.5 |
| Fast | PUT /api/onboarding/descriptions/about | 38 | 15.2 | 24.2 |
| Fast | POST /api/onboarding/descriptions/about/analysis | 32 | 15.8 | 28.6 |
| Fast | GET /api/onboarding/jobs/:id | 36 | 17.5 | 63.9 |
| Fast | PATCH /api/onboarding/suggestions/:id | 18 | 15.9 | 42.0 |
| Fast | PUT /api/onboarding/descriptions/partner | 2 | 13.5 | 17.7 |
| Fast | POST /api/onboarding/descriptions/partner/analysis | 2 | 15.6 | 21.0 |
| Fast | GET /api/onboarding/preview | 8 | 9.9 | 41.0 |
| Fast | PUT /api/onboarding/preferences | 6 | 11.3 | 16.3 |
| Fast | GET /api/discover | 6 | 25.1 | 33.9 |
| Real | GET /api/onboarding/personas | 2 | 5.5 | 6.9 |
| Real | POST /api/onboarding/session | 1 | 71.5 | 71.5 |
| Real | GET /api/onboarding/state | 6 | 31.8 | 68.6 |
| Real | PUT /api/onboarding/descriptions/about | 1 | 34.3 | 34.3 |
| Real | POST /api/onboarding/descriptions/about/analysis | 1 | 22.5 | 22.5 |
| Real | GET /api/onboarding/jobs/:id | 32 | 5.9 | 33.2 |
| Real | PUT /api/onboarding/descriptions/expectations | 1 | 31.9 | 31.9 |
| Real | PATCH /api/onboarding/suggestions/:id | 1 | 39.1 | 39.1 |
| Real | GET /api/onboarding/preview | 1 | 86.5 | 86.5 |

The slowest observed real-model status poll was 17484.4 ms before worker isolation and 84.0 ms in the current run. The real browser test requires an unrelated description write to complete in under five seconds during analysis. These are before/after spot checks, with different warmup and machine load.

HTTP durations are server-side elapsed time through real local requests and isolated SQL, including transaction work where applicable. Analysis acknowledgement excludes background inference. Initial model loading can include downloading a model artifact. The scripted real-model browser test includes browser interactions, SQL, polling and inference. These are small workloads and do not measure networked production throughput.
