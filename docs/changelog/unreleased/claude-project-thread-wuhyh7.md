## Docs — schema version for behaviour events (2026-12-17)

- SPEC §41.3: every behaviour event carries `v`, the schema version of its own type; `app/modules/intelligence/shared.ts` keeps a registry of at most two versions per type (current and previous); released schemas never change; a version leaves the registry only 60 days after ingestion last accepted it (raw-event retention).
- SPEC §41.5: `user_events` and `impression_events` get `schema_version smallint NOT NULL DEFAULT 1` on the partitioned parent; stored rows are never upgraded; every reader goes through one upcaster per event type, enforced by an architecture check.
- SPEC §41.6: ingestion validates each event against its declared version and drops unknown types, unknown or too-old versions silently, counted by reason; still 202 with no body, same limits.
- Docs only: the event tables and ingestion do not exist yet; OR-0d builds them with the version from the start.
