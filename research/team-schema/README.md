# Luvora matching and Discovery schema

This package adds the data used by Compatibility, For You, and Discovery to the team's ERD. It assumes PostgreSQL and existing UUID keys on `users.id`, `posts.id`, and `relationships.id`. The ERD shows key relationships without specifying SQL types. Check your team's actual DDL before applying the files.

| File | When to use it | Creates |
|---|---|---|
| `01_matching_and_discovery.sql` | Structured matching, learned For You, and story Discovery | 12 tables, plus columns on three existing tables |
| `02_discovery_embeddings.sql` | Optional semantic ranking for Discovery stories | 1 table |
| `03_profile_bio_embeddings.sql` | Optional For You experiment on existing public bios | 1 table and 1 column on `interaction_events` |

The 12 core tables include `interaction_events`, which takes over the role of the ERD's `discovery_actions`. Keep the legacy table during migration. Moving its supported rows and retiring it after reconciliation makes the net core addition 11 tables. `match_requests`, `relationships`, `messages`, and the remaining product tables come from the existing ERD.

## Profile and matching settings

| Where the user enters it | Stored in | How the MVP uses it |
|---|---|---|
| Public profile bio | Existing `profiles.bio` | Displays the introduction to eligible viewers. |
| Relationship goal on the profile | `profiles.relationship_goal` | Displays the same selected goal that Compatibility compares with each viewer's preferences. |
| Private match settings | `user_preferences` and `preference_items` | Applies editable hard filters and soft preferences. Each match setting comes from an explicit user choice. |
| Profile questionnaire and interests | `user_traits` and the ERD's `user_interests` | Uses structured answers and selected interests for two-way scoring. |
| Optional For You learning | `profiles.allow_behavioural_personalization`, `interaction_events`, and `learned_preference_features` | Uses eligible profile activity, such as saves and match requests, to influence ordering when personalization is on. |

Someone can mention hiking in their bio and separately select hiking as a structured interest. The first choice is visible on their profile. The second can contribute to Compatibility. The `use_shared_interests` setting defaults to on, matching the prototype, and users can turn off that scoring component for their side of the comparison.

### Optional For You bio experiment

The experiment uses the bio a person already wrote in `profiles.bio`. It embeds eligible public bios into `user_embeddings`, then uses the bios of profiles a viewer saved or requested as a small ranking signal for eligible For You profiles. Compatibility and hard filters use structured fields. `interaction_events.target_bio_hash` records the source bio fingerprint at the time of an eligible action. The reader checks that fingerprint and the stored embedding against the current bio so an old action cannot teach the model from edited text.

The current prototype enables this path in a non-production environment with `LUVORA_PROFILE_BIO_LAB=1`, synthetic profiles, and the viewer's behavioral personalization opt-in. Applying SQL makes the storage available. The default MVP uses file 01 and its structured matching fields. Before introducing the bio signal to users, surface its use in their For You personalization controls.

## Apply to a development copy

1. Confirm the team database uses the ERD table names, `profiles.user_id` and `user_preferences.user_id` point to `users.id`, and the three referenced primary keys use UUIDs. Adapt the FK and cursor ID types together if the existing database uses another key type. The SQL uses `gen_random_uuid()`.
2. Apply file 01 once. Files 02 and 03 are independent optional additions that require pgvector. Apply file 02 for semantic story ranking. The current prototype's Discovery query joins `discovery_post_embeddings`, so use file 02 if reusing that query as written. For topic-only Discovery, use a query that reads the core tables. Apply file 03 only for the For You bio experiment.
3. Backfill existing profiles with normalized region codes and confirmed relationship goals. Turn on discoverability for profiles that meet eligibility and visibility requirements. Classify existing posts and set a trusted publication timestamp and pair link where applicable. New columns that require backfill start nullable. An unclassified post or one with no publication timestamp stays out of Discovery.
4. Translate supported legacy `discovery_actions.action` values to canonical romantic event types. Preserve `created_at` and use an idempotency key such as `legacy-discovery-action:<id>`. Reconcile unmapped rows before moving reads and writes to the new ledger. Keep match state in `match_requests` and `relationships`, even when an old action resembles a request.
5. Integrate the repository mappings and policy checks below. The test prototype already creates many of these tables in its own migrations. These files are for the team's ERD-shaped database. For the prototype database, use its existing migrations and port the target changes as a new versioned migration.

You can run the core SQL in a PostgreSQL query editor or with `psql` from the extracted folder.

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f 01_matching_and_discovery.sql
```

Run either of these commands if you need its optional feature.

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f 02_discovery_embeddings.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f 03_profile_bio_embeddings.sql
```

### If you applied the previous schema package

Apply this targeted change to the existing ERD-based database.

```sql
ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS use_shared_interests boolean NOT NULL DEFAULT true;
```

Use the revised application mappings and turn off `LUVORA_ONBOARDING_DEMO`. Keep `LUVORA_PROFILE_BIO_LAB` off for the MVP and enable it only for the optional experiment. Reuse any existing `discovery_post_embeddings` table for optional story ranking. If the original semantic SQL already created `user_embeddings` and `interaction_events.target_bio_hash`, the bio experiment can use those existing objects.

## Existing tables extended by file 01

| ERD table | Added columns | Existing data reused |
|---|---|---|
| `profiles` | `region_code`, `relationship_goal`, `is_discoverable`, `allow_behavioural_personalization` | `birth_date`, `gender`, `location_area`, `bio`, `profile_completed_at`. Read the display name from `users.display_name`. |
| `user_preferences` | `preferred_regions`, `preferred_relationship_goals`, `hard_age`, `hard_region`, `hard_goal`, `use_shared_interests` | `min_age`, `max_age`, `preferred_genders`, `max_distance_km`. The current prototype matches by region. Distance requires a location source and a distance rule. |
| `posts` | `title`, `post_type`, `relationship_id`, `published_at`, `content_revision` | `caption`, `audience`, `status`, `author_id`, `created_at`, and associated `post_media`. |

## Repository mappings and transaction rules

| Concern | Integration rule |
|---|---|
| Match preferences | Read prototype `partner_preferences.preferred_age_min/max` from ERD `user_preferences.min_age/max_age`. Map the viewer's seeking genders from `preferred_genders`. Normalize case and enum values at the repository boundary. Use validated 18+ age ranges and explicit regions/goals when their hard flags are enabled. |
| Shared-interest setting | Map `user_preferences.use_shared_interests` to the scorer's `preferences.sharedInterests` in place of the prototype's fixed true value. The scorer evaluates this flag independently for each direction in Compatibility. |
| Compatibility eligibility | Check account and profile eligibility, mutual hard preferences, blocks in both directions, and availability derived from current relationship state. Recheck these on every snapshot page and before sending or accepting a request. A stored ranking is an ordering aid. |
| Connection requests | Use `match_requests` for pending, accepted, declined, or cancelled requests and `relationships` for the resulting pair. Create the pending row and `connection_requested` event in one transaction. On acceptance, lock both users in stable ID order, recheck eligibility and your agreed match cap, then update the request and create the relationship together. Use the existing unique `relationships.request_id`. Once status values are fixed, add uniqueness for open requests and active relationships on the unordered pair, with a participant self-pair check. |
| Romantic learning | `user_traits` describes the profile, `preference_items` describes the desired partner, and `learned_preference_features` is a derived projection. The current prototype writes the long-term feature. Populate the short-term value when a two-window model is enabled. Apply `importance_weight` or `is_required` only when the selected scoring and eligibility code implements those rules. |
| Personalization settings | Both personalization flags default to off in this target schema. Treat a missing `discovery_settings` row as off. The prototype Discovery repository currently defaults a missing row to on, so change that fallback at cutover. Invalidate cached rankings on preference, mute, consent, or availability changes and retain read-time visibility checks. |
| Feed contents | Use `caption` as prototype `body`, `audience` as visibility, and `status` as publication state. Map those enums explicitly. The storage type `relationship` renders as Couples and maps to `relationship_story` in the existing Discovery API. Apply hard mutes before ranking, and on cached pages. |
| Shared posts | Verify that the author and each approver are members of the attached relationship. Require eligible pair status and approvals from both members for the current revision before showing a shared post. Use `allow_pair_ranking` from both current approvals only for pair-trait ranking. Story-topic ranking can use eligible public content independently. A solo dating post can omit the pair link when it contains only the author's account. |
| Editing shared content | In one transaction, lock the post and bump `content_revision` when changing the title, caption, pair, audience, or media shown to viewers. Approval writes lock the same post and verify the submitted revision. Every read joins approvals on the exact current revision. The foreign keys enforce that the post and approver exist. Membership and current-revision checks happen in the service. |
| Discovery events and reset | Verify impression viewer, snapshot, post, and position against a current delivery before recording. `request_id` deliberately has no FK to the short-lived snapshot. An expired snapshot deletes its delivery rows and preserves the accepted events. For reset, lock the viewer settings row and store the latest viewer event sequence. Reset limits learning from past events while retaining explicit saves and hides in the current Discovery implementation. |
| Derived data | Prototype snapshot TTLs are one hour for Matches and 20 minutes for Discovery. Use expiry cleanup and always scope a cursor to its viewer. Rebuild learned features from eligible history. For optional Discovery vectors, compare the stored hash with the current story text before using a vector. |

### Example

Maya's `user_traits` says her own sociability score is 42. Her `preference_items` row says she prefers a partner closer to 65. Compatibility uses each person's traits and preferences in both directions. When Maya saves Alex's profile, one row goes into `interaction_events`. When she saves a cooking story, that action goes into `discovery_events`, where it can help rank later stories. If the couple edits that story from revision 1 to revision 2, the two approvals for revision 1 stay in history and no longer qualify revision 2 for publication.

## Column dictionary

Required means the column is non-null. Database defaults are listed where present. For timestamps, `timestamptz` stores a point in time and the app formats it for the viewer. The SQL files contain the full constraints and indexes.

### Existing profiles · `profiles`

Matching columns added to each profile.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `region_code` | `text` | No | — | Normalized region code used in filtering, such as SG. |
| `relationship_goal` | `text` | No | - | User-selected goal key, such as long-term. Used for the profile badge and by Compatibility. |
| `is_discoverable` | `boolean` | Yes | `false` | Visibility switch for appearing in profile feeds. |
| `allow_behavioural_personalization` | `boolean` | Yes | `false` | Viewer's opt-in for behavior-based For You ranking. |

### Existing user preferences · `user_preferences`

Filter columns added to the existing one-row-per-user preferences.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `preferred_regions` | `text[]` | Yes | `'{}'` | Accepted or preferred region keys. |
| `preferred_relationship_goals` | `text[]` | Yes | `'{}'` | Accepted or preferred partner goal keys. |
| `hard_age` | `boolean` | Yes | `true` | Treat the existing age bounds as mandatory. |
| `hard_region` | `boolean` | Yes | `false` | Require a region in the preferred list. |
| `hard_goal` | `boolean` | Yes | `false` | Require a relationship goal in the preferred list. |
| `use_shared_interests` | `boolean` | Yes | `true` | Include shared interests when scoring how candidates fit this user's preferences. |

### Existing posts · `posts`

Story columns added to the existing publishing entity.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `title` | `text` | No | — | Optional heading shown above the existing caption. |
| `post_type` | `text` | No | — | single, dating, or relationship. NULL until classified. |
| `relationship_id` | `uuid` | No | — | Optional FK to relationships.id. Required for relationship stories. |
| `published_at` | `timestamptz` | No | — | Actual publication time used by Discovery. |
| `content_revision` | `bigint` | Yes | `1` | Positive version incremented whenever the visible content or pair changes. |

### User traits · `user_traits`

What describes the profile. Primary key is (user_id, trait_key).

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `user_id` | `uuid` | Yes | — | FK to users.id for the person being described. |
| `trait_key` | `text` | Yes | — | Trait key, such as sociability, communication, or planning. |
| `score` | `numeric(5,2)` | Yes | — | Observed or confirmed numeric trait on a 0 to 100 scale. |
| `source` | `text` | Yes | `'manual'` | Provenance, such as manual, questionnaire, or synthetic. |
| `updated_at` | `timestamptz` | Yes | `now()` | When the value was last written. |

### Preference items · `preference_items`

What a person wants in a partner. Primary key is (user_id, feature_key).

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `user_id` | `uuid` | Yes | — | FK to users.id for the owner of the preference. |
| `feature_key` | `text` | Yes | — | Feature key aligned with the trait vocabulary. |
| `desired_value` | `numeric(5,2)` | Yes | — | Desired partner trait on a 0 to 100 scale. |
| `importance_weight` | `numeric(5,2)` | Yes | `1` | Positive relative weight for scorers that support weighting. |
| `is_required` | `boolean` | Yes | `false` | Explicit hard requirement for eligibility logic that implements this field. |

### Blocks · `blocks`

One direction per user action. Primary key is (blocker_id, blocked_id). Eligibility looks up both directions.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `blocker_id` | `uuid` | Yes | — | FK to users.id for the user who issued the block. |
| `blocked_id` | `uuid` | Yes | — | FK to users.id for the person being blocked. |
| `created_at` | `timestamptz` | Yes | `now()` | Time the block was recorded. |

### Romantic interaction events · `interaction_events`

Append-only action ledger for profile feeds. Primary key is id. A viewer and idempotency key form a unique pair.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `id` | `uuid` | Yes | `gen_random_uuid()` | Unique row identifier. |
| `viewer_id` | `uuid` | Yes | — | FK to users.id for the acting viewer. |
| `target_user_id` | `uuid` | Yes | — | FK to users.id for the other person. |
| `event_type` | `text` | Yes | — | Canonical profile or connection event. Exact allowed values are in file 01. |
| `event_context` | `text` | Yes | `'romantic'` | romantic. Discovery has its own content event ledger. |
| `idempotency_key` | `text` | Yes | — | Client or server-generated retry key scoped to the viewer. |
| `created_at` | `timestamptz` | Yes | `now()` | Server-assigned event timestamp. Preserve trusted historical time during backfill. |
| `target_bio_hash` | `text` | No | - | Added by optional file 03. SHA-256 of the public bio at the time of a save or match request used by the experiment. |

### Learned preference features · `learned_preference_features`

Derived For You scores. Primary key is (user_id, model_context, feature_key).

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `user_id` | `uuid` | Yes | — | FK to users.id for the viewer whose taste was learned. |
| `model_context` | `text` | Yes | `'romantic'` | romantic for this projection. |
| `feature_key` | `text` | Yes | — | Feature being learned, such as planning. |
| `long_term_value` | `numeric(7,3)` | Yes | `0` | Longer-window signed preference signal from -1 to 1. |
| `short_term_value` | `numeric(7,3)` | Yes | `0` | Shorter-window signed preference signal from -1 to 1. |
| `evidence_count` | `integer` | Yes | `0` | Number of qualifying observations used by the projection. |
| `updated_at` | `timestamptz` | Yes | `now()` | Last recomputation time. |

### Profile ranking snapshots · `ranking_snapshots`

Short-lived Compatibility and For You pages. Primary key is id.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `id` | `uuid` | Yes | `gen_random_uuid()` | Opaque snapshot identifier. |
| `viewer_id` | `uuid` | Yes | — | FK to users.id for the snapshot owner. |
| `mode` | `text` | Yes | — | compatibility or for-you. |
| `algorithm_version` | `text` | Yes | — | Ranking version used to generate this order. |
| `created_at` | `timestamptz` | Yes | `now()` | Snapshot creation time. |
| `expires_at` | `timestamptz` | Yes | — | Time after which the cursor must be replaced. |
| `item_ids` | `uuid[]` | Yes | — | Ordered list of profile user UUIDs. |
| `scores` | `jsonb` | Yes | — | JSON array with one score and evidence object per item_ids entry, in matching order. |

### Post topics · `post_topics`

Reusable topic keys attached to a post. Primary key is (post_id, topic_key).

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `post_id` | `uuid` | Yes | — | FK to posts.id. |
| `topic_key` | `text` | Yes | — | Normalized tag such as cooking or quality_time. |

### Post participant approvals · `post_participant_approvals`

One decision per participant and revision. Primary key is (post_id, user_id, post_revision).

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `post_id` | `uuid` | Yes | — | FK to posts.id for the shared story. |
| `user_id` | `uuid` | Yes | — | FK to users.id for the participant making the decision. |
| `post_revision` | `bigint` | Yes | — | The exact content revision being reviewed. |
| `approval_status` | `text` | Yes | `'pending'` | pending, approved, or declined. |
| `approved_at` | `timestamptz` | No | — | Required for an approved decision. NULL for other states. |
| `allow_pair_ranking` | `boolean` | Yes | `false` | Explicit opt-in for the pair-fit ranking signal on this revision. |
| `updated_at` | `timestamptz` | Yes | `now()` | Time the decision or ranking opt-in was last changed. |

### Discovery settings · `discovery_settings`

One settings row per viewer. Primary key is viewer_id.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `viewer_id` | `uuid` | Yes | — | FK to users.id for the viewer. |
| `enabled` | `boolean` | Yes | `false` | Whether behavioral Discovery ranking is enabled. |
| `reset_through` | `bigint` | Yes | `0` | Inclusive event-sequence cutoff for learned interests. |
| `muted_post_types` | `text[]` | Yes | `'{}'` | Hard exclusions for any of single, dating, and relationship. |
| `muted_tags` | `text[]` | Yes | `'{}'` | Hard exclusions using the same normalized topic keys as post_topics. |

### Discovery events · `discovery_events`

Story and topic action ledger. Primary key is seq. A viewer and event ID form a unique pair.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `seq` | `bigint` | Yes | Generated identity | Server-generated event ordering and reset sequence. |
| `viewer_id` | `uuid` | Yes | — | FK to users.id for the acting viewer. |
| `event_id` | `uuid` | Yes | — | Opaque event UUID reused when retrying a write. |
| `post_id` | `uuid` | No | — | FK to posts.id for post actions. |
| `topic` | `text` | No | — | Normalized topic key for topic actions. |
| `event_type` | `text` | Yes | — | Impression, story action, or topic action. Exact values are in file 01. |
| `request_id` | `uuid` | No | — | Delivered Discovery snapshot UUID. Used only for impressions. |
| `position` | `integer` | No | — | One-based delivered position. Used only for impressions. |
| `occurred_at` | `timestamptz` | Yes | `clock_timestamp()` | Server-assigned event timestamp. |

### Discovery snapshots · `discovery_snapshots`

Short-lived story order for cursor pagination. Primary key is id.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `id` | `uuid` | Yes | `gen_random_uuid()` | Opaque request or snapshot UUID. |
| `viewer_id` | `uuid` | Yes | — | FK to users.id for the snapshot owner. |
| `expires_at` | `timestamptz` | Yes | — | Time after which this cursor stops working. |
| `items` | `jsonb` | Yes | — | Ordered JSON array of ranked post IDs and ranking metadata. |

### Discovery deliveries · `discovery_deliveries`

Records returned items for verifying impressions. Primary key is (snapshot_id, position). A post occurs once per snapshot.

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `snapshot_id` | `uuid` | Yes | — | FK to discovery_snapshots.id. |
| `position` | `integer` | Yes | — | One-based position in the full ranking. |
| `post_id` | `uuid` | Yes | — | FK to posts.id for the story actually returned at that position. |

### Discovery post embeddings · `discovery_post_embeddings`

Versioned story vectors. Primary key is (post_id, model, version).

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `post_id` | `uuid` | Yes | — | FK to posts.id. |
| `model` | `text` | Yes | — | Embedding model identifier. |
| `version` | `text` | Yes | — | Model and input pipeline version. |
| `source_hash` | `text` | Yes | — | SHA-256 of the canonical input. The prototype hashes title, newline, and body. |
| `embedding` | `vector(384)` | Yes | — | Fixed 384-dimensional vector. |

### Profile bio embeddings · `user_embeddings`

Versioned vectors for the optional For You experiment. Primary key is (user_id, text_category, text_role, embedding_model, embedding_version).

| Column | PostgreSQL type | Required | Default | Meaning |
|---|---|---|---|---|
| `user_id` | `uuid` | Yes | - | FK to users.id for the public bio's owner. |
| `text_category` | `text` | Yes | - | Source namespace. The current prototype uses `profile-bio-lab:v1`. |
| `text_role` | `text` | Yes | - | `self`, since the source is the profile owner's bio. |
| `embedding_model` | `text` | Yes | - | Embedding model identifier. |
| `embedding_version` | `text` | Yes | - | Model and input pipeline version. |
| `embedding` | `vector(384)` | Yes | - | Fixed 384-dimensional representation of the bio. |
| `source_text_hash` | `text` | Yes | - | SHA-256 of the exact public bio text used for this vector. |
| `updated_at` | `timestamptz` | Yes | `now()` | Most recent generation time. |

## Verification

All three SQL files ran successfully against an isolated PGlite PostgreSQL fixture based on the ERD, with pre-existing profiles, requests, posts, and discovery actions. The 46 checks covered the core schema without extensions, the shared-interest setting and scorer mapping, revision-specific approvals, event deduplication, and both optional vector stores. Bio tests also covered existing and new profile-open events and confirmed that editing a bio invalidates old evidence. The team's actual database DDL and data were unavailable for a live migration test.

[Original Luvora ERD](https://chatgpt.com/library?file_id=libfile_5e1fdf76fc108191bb53953bdd1e2dd0&account_id=personal) · [Matching and Discovery prototype](https://chatgpt.com/library?file_id=libfile_8934e3a6eb108191837bcdf201ef6506&account_id=personal)
