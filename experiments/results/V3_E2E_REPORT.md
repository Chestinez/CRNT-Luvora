# V3 Playwright and backend verification

The test harness applies the real SQL migrations to disposable PostgreSQL WASM with pgvector, then serves the existing Express app over HTTP using the pg client. The deterministic provider is injected only in test mode. The real suite calls local Qwen and stores real BGE/E5 vectors.

| Suite | Passed | Failed | Skipped | Duration s |
|---|---:|---:|---:|---:|
| Deterministic Chromium | 32 | 0 | 0 | 48.1 |
| Real local AI Chromium | 1 | 0 | 0 | 24.1 |

Desktop Chromium plus a 375 × 812 mobile viewport and keyboard entry. Retries are disabled. Screenshot, trace and video are retained on failure. The first fast run timed out locating the manual Topic control. Explicit accessible names fixed it. The raw browser capture is omitted from the published archive.

The configured developer PostgreSQL connection refused TCP connections on port 5433. That database was not migrated. The isolated SQL checks exercise revision conflicts, access scoping, explicit preference precedence, model-version isolation and preservation of V2 records by migration 004.

[Deterministic JSON](v3-fast.json) · [Real-model JSON](v3-real.json) · [Deterministic HTML report](../../playwright-report/v3-fast/index.html) · [Real-model HTML report](../../playwright-report/v3-real/index.html)
