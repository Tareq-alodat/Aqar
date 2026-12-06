import type { Knex } from "knex";

type Task = () => PromiseLike<unknown>;

/**
 * Runs independent queries for one result: in parallel on the pool, one after another inside a transaction.
 *
 * A transaction is a single connection, and `Promise.all` on it sends a query while another is still running
 * (pg: "Calling client.query() when the client is already executing a query", removed in pg 9). Pass thunks,
 * not query builders: a Knex builder starts when it is awaited, so building them up front is fine, but
 * awaiting them together is not.
 */
export async function allQueries<T extends readonly Task[]>(db: Knex | Knex.Transaction, tasks: T): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  type Out = { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
  if ((db as { isTransaction?: boolean }).isTransaction) {
    const out: unknown[] = [];
    for (const task of tasks) out.push(await task());
    return out as Out;
  }
  return (await Promise.all(tasks.map((task) => task()))) as Out;
}
