## M-arch 5b-(c): the listing.submitted event (2026-12-07)

Internal; no behaviour change.

- **New** `server/kernel/events.ts`: the event map, `emit(trx, "listing.submitted", payload)`, `registerEventHandler` and `DomainEventRejected(code)`. Handlers run in the publisher's transaction, in registration order; an event that needs a handler throws if none is registered. The store is on `globalThis` (the build and Vite load their own copy of the kernel).
- `submitDraft` (listings) emits `listing.submitted` exactly where it called `assignOnSubmit`; moderation's `onListingSubmitted` handles it. A refused choice of supervisor is a `DomainEventRejected` with the same code, mapped to the same `SubmissionError` codes (`supervisor_unavailable`, `supervisor_change_used`); the whole submit rolls back and the listing stays a draft. The row lock is taken in the same place as before.
- Registered in `createServer`, in the DB test setup (`server/db/test/registerWiring.ts`, which also registers the StaffDirectory port) and in the seed. Listings no longer imports moderation for assignment.
- `check:architecture`: no count changed.
- Tests: unit tests of the dispatcher (loud failure, order, no duplicate registration, rejection, shared store); a DB test of the handler (assigns as before, a refused choice rolls the caller's transaction back, unregistered fails loudly).
