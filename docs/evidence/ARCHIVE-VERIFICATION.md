# Archive verification

The isolated archive checkout was verified on 29 November 2026 Singapore time. This is a fresh check of the published snapshot. Original experiment and test evidence is listed in the [source date index](SOURCE-DATES.md).

| Check | Result |
| --- | --- |
| `npm test` at the repository root | 42 passed, 0 failed |
| `npm test` from `research/v6` | 9 passed, 0 failed |
| `npm run test:discovery:e2e` against an isolated local test server | 4 passed, 0 failed |

The Discovery browser suite covers the feed, saves and undo, cursor and visibility boundaries, and recovery from a database error. The fresh run used the archived [browser cases](../../tests/e2e/discovery.spec.js), the bundled test server and a local Chromium browser. It is separate from the historical 9 November browser attempt.

[Discovery browser run summary](discovery-playwright-archive-check.json)
