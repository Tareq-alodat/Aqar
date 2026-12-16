import { afterAll, expect } from "vitest";
import { listingCopyDisagreements, listingIdDisagreements } from "./listingCopy";
import { createTestDb } from "./testDb";

/**
 * Setup file (vitest.db.config.ts): after every DB test file, the OR-0a copies must agree (SPEC §40.1a). The
 * files between them write `properties` through every service, so a write that forgot the double write
 * (`syncListings`) fails the file that made it. A test that writes `properties` with its own SQL calls
 * `syncListings` like the seeds do.
 */
afterAll(async () => {
  const db = createTestDb();
  try {
    const problems = [...(await listingCopyDisagreements(db)), ...(await listingIdDisagreements(db))];
    expect(problems.slice(0, 20), "OR-0a: properties and listings disagree after this test file").toEqual([]);
  } finally {
    await db.destroy();
  }
});
