import type { Knex } from "knex";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "../../db/test/testDb";
import { allQueries } from "./queries";

/**
 * Concurrent queries on one connection (pg: "already executing a query"). Regression for buildView, which ran
 * three queries with Promise.all and is called inside transactions (staff edits, resubmission).
 */
let db: Knex;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db.destroy();
});

/**
 * The largest number of queries waiting behind a running one on any client, while `fn` runs. With `hold`, a query
 * that finds its client busy is only counted and sent once the client is idle, so the case that shows the bug
 * never really sends a query on a busy connection (that would make pg print its deprecation warning, which pg 9
 * turns into an error).
 */
async function busiestQueue(fn: () => Promise<unknown>, hold = false): Promise<number> {
  const proto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown; _queryQueue: unknown[] };
  const query = proto.query;
  let max = 0;
  proto.query = function (this: typeof proto, ...args: unknown[]) {
    max = Math.max(max, this._queryQueue.length);
    if (hold && this._queryQueue.length > 0) {
      const wait = () => (this._queryQueue.length > 0 ? setImmediate(wait) : void query.apply(this, args));
      setImmediate(wait);
      return undefined;
    }
    return query.apply(this, args);
  };
  try {
    await fn();
  } finally {
    proto.query = query;
  }
  return max;
}

const three = (q: Knex) => [() => q.raw("SELECT pg_sleep(0.02)"), () => q.raw("SELECT 2 AS n"), () => q.raw("SELECT 3 AS n")] as const;

describe("allQueries (server/kernel/db/queries.ts)", () => {
  it("inside a transaction, sends one query at a time and keeps the order of the results", async () => {
    const results = await db.transaction(async (trx) => {
      let out: unknown;
      expect(await busiestQueue(async () => (out = await allQueries(trx, three(trx))))).toBe(0);
      return out as Array<{ rows: Array<Record<string, unknown>> }>;
    });
    expect(results.slice(1).map((r) => Number(r.rows[0]!.n))).toEqual([2, 3]);
  });

  it("the check sees the bug: Promise.all on a transaction queues a query behind a running one", async () => {
    const max = await db.transaction((trx) => busiestQueue(() => Promise.all(three(trx).map((task) => task())), true));
    expect(max).toBeGreaterThan(0);
  });

  it("on the pool, the queries run on separate connections", async () => {
    expect(await busiestQueue(() => allQueries(db, three(db)))).toBe(0);
  });
});
