import pg from "pg";
import { afterEach } from "vitest";

/**
 * DB tests fail when a query is sent on a pg connection that is still busy (setup file, vitest.db.config.ts).
 *
 * pg 8 warns "Calling client.query() when the client is already executing a query" (removed in pg 9). It means
 * queries were started together on one connection — usually `Promise.all` on a Knex transaction — which can
 * interleave with the transaction's other work. Run them with `allQueries` (server/kernel/db/queries.ts).
 *
 * Two detectors, both failing the test in `afterEach` with a stack:
 * - pg's own warning (a `process` "warning" event). pg emits it only once per process, so on its own it would
 *   miss every later case in the same test file;
 * - the same check pg makes, on every query: a query sent while the client still has queued work. Its stack is
 *   taken at the call (Knex frames; the test name says which test).
 */
const PG_BUSY_CLIENT = /already executing a query/;
const KEY = Symbol.for("aqar.test.pgBusyClient");
interface State {
  seen: Error | null;
  installed: boolean;
}
const state = ((globalThis as Record<symbol, unknown>)[KEY] ??= { seen: null, installed: false }) as State;

if (!state.installed) {
  state.installed = true;
  process.on("warning", (warning) => {
    if (PG_BUSY_CLIENT.test(warning.message)) state.seen ??= warning;
  });
  const proto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown; _queryQueue?: unknown[]; pipeline?: boolean };
  const query = proto.query;
  proto.query = function (this: typeof proto, ...args: unknown[]) {
    if (Array.isArray(this._queryQueue) && this._queryQueue.length > 0 && !this.pipeline) {
      const sql = String((args[0] as { text?: string } | undefined)?.text ?? args[0]).replace(/\s+/g, " ").slice(0, 200);
      state.seen ??= new Error(`query sent while the connection is busy: ${sql}`);
    }
    return query.apply(this, args);
  };
}

afterEach(async () => {
  // Let a warning emitted by the test's last query arrive first.
  await new Promise((resolve) => setImmediate(resolve));
  const seen = state.seen;
  if (!seen) return;
  state.seen = null;
  throw new Error(`A query was sent on a busy DB connection (queries started together on one transaction?): ${seen.message}\n${seen.stack ?? ""}`);
});
