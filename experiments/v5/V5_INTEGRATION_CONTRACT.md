# V5 integration contract

| Concept | Required fields and behavior |
|---|---|
| Authoritative person | Existing eligibility and scoring profile fields, current revision, scored self traits, confirmed tags, explicit desired traits and dealbreakers. The lab adapter uses fictional profiles. |
| Visible profile snapshot | Compact numeric self traits, canonical tags, revision and content hash. The feed records it at delivery. Raw description text and the other person's private wishes are excluded from explanations. |
| Feedback event | Server-scoped viewer, target, event ID, lab clock, delivery and position, policy ID, action, and delivered feature snapshot. An impression confirms a card was in view. Explicit action requests must refer to delivered positions. |
| Learned attraction | Distinct-target evidence weighted by kind and time. Short and long windows carry separate confidence. Explicit profile state remains a separate object. |
| Ranking | Current mutual eligibility and explicit dealbreakers precede scoring. In the lab a selector compares supported algorithms. An opt-out uses structured ranking. |
| Lab persistence | Migration 007 adds only the synthetic session table. HTTP-only opaque cookies scope sessions. Compare-and-swap updates protect concurrent feedback and retries. Session rows expire after four hours and expired rows are pruned on new session creation. |
| Undo, hiding and deletion | Undo save cancels save evidence. Hide excludes the target from that lab feed. A block is checked at delivery and interaction time. A lab forget operation removes the fictional target and their interaction snapshots. A reset clears the session's learned events and deliveries. |

The production matching path still needs a real identity and event contract, permissioned data lifecycle, persistent profile versions, cache invalidation when authoritative data changes, and consented feedback instrumentation. Synthetic lab controls are limited to sociability edits, tag suggestions/muting, visibility/blocking, time, and the provided interaction actions. Connection acceptance/decline exist in the simulator and training labels. The lab request button records an experiment signal. It does not contact another user.

Mount and enable with migration 007 and `LUVORA_MATCHING_V5_LAB=1` in a local environment. Open `/matching-v5-lab.html`. The endpoint refuses production mode. Package commands are `npm run experiment:v5`, `npm run experiment:v5:traits`, `npm run test:v5`, and `npm run test:v5:browser`. The SQL/Chromium harness requires Node 22.15+ for module hooks. Playwright's installed Chromium or a local browser specified by `DISCOVERY_CHROME` is used for the browser run.

