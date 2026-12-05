## Asking-price snapshots (2026-12-05)

SPEC §28.7, §18. The start of the indicator history; no UI.

- **Migration** `…_listing_indicator_snapshots`:
  - One row per event: `published`, `price_changed` or `closed`, with its time and only what exists today (asking price, currency, status, area, property type).
  - Milestone 12b adds the indicator columns and the `monthly` event.
- **Written by a trigger on `properties`**, so every code path is covered:
  - approval and bulk approval → `published`, also when a listing goes back from reserved;
  - any change of the asking price on a listing that has been on the market, an accepted price proposal included → `price_changed`;
  - archive, sold or rented → `closed`.
  - Listings never on the market get none. Publishing with a new price in one statement writes one row.
- **Append-only** (the same triggers as `audit_log`) and **staff-only**: nothing reads it yet. The seed truncates it with the other append-only tables.
- **Backfill:** one `published` row per listing published now, at its `published_at`.
- **Tests (DB):** the backfill, approval through the moderation service, an accepted vs a declined price proposal, archive / sold / rented, re-publish after a reservation, never-published listings and non-price edits ignored, one row for a publish with a new price, and append-only.
