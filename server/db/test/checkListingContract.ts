import { afterAll, expect } from "vitest";
import { listingContractProblems } from "./listingSplit";
import { createTestDb } from "./testDb";

/**
 * Setup file (vitest.db.config.ts): after every DB test file, the listings contract check must pass (SPEC §40.1a,
 * OR-0c PR 4): every listing has its property, `listing_id` is set and consistent on the listing-level tables, and
 * nothing wrote the frozen offer columns of `properties`. The files between them write through every service, so a
 * write that forgot `listing_id` (or wrote a property column through the wrong id) fails the file that made it.
 */
afterAll(async () => {
  const db = createTestDb();
  try {
    expect((await listingContractProblems(db)).slice(0, 20), "OR-0c: the listings contract check failed after this test file").toEqual([]);
  } finally {
    await db.destroy();
  }
});
