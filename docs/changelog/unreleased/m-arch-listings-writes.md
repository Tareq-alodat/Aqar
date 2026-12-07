## M-arch 5b-(a): listings write functions (2026-12-07)

Internal; no behaviour change.

- **New** `server/modules/listings/services/listingWriteService.ts`, exported from the module entry: `setListingAssignee`, `markReviewReminded`, `markOverdueReassigned`, `applyReviewDecision`, `setListingType`, `recordPriceChange`, `applyAcceptedPrice`, `touchListing`. Each runs in the caller's transaction.
- **Moderation** (`assignmentService`, `availabilityService`, `moderationService`, `staffEditService`) no longer writes to `properties` or `price_history` itself: 12 write sites replaced. `applyReviewDecision` writes the `status_history` row (from the status read under the lock); audit entries and notifications stay in moderation.
- Assigning with the lister's one supervisor change is now one UPDATE instead of two in the same transaction.
- `check:architecture`: table-ownership 176 → 163 (moderation 76 → 63); other counts unchanged.
- Tests: unit tests of the decision and type-correction columns; a DB test for each function, including the `status_history` rows.
