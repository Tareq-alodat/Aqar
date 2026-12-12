import type { Knex } from "knex";

/** Ids of the active super_admins (who is told about a failed official-statistics fetch). Identity owns `users`. */
export async function activeSuperAdminIds(db: Knex | Knex.Transaction): Promise<number[]> {
  return (await db("users").where({ role: "super_admin", status: "active" }).orderBy("id").pluck("id")) as number[];
}
