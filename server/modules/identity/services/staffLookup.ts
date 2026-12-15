import type { Knex } from "knex";

/** Ids of the active super_admins (who is told about a failed official-statistics fetch). Identity owns `users`. */
export async function activeSuperAdminIds(db: Knex | Knex.Transaction): Promise<number[]> {
  return (await db("users").where({ role: "super_admin", status: "active" }).orderBy("id").pluck("id")) as number[];
}

/** A user's role, or null when there is no such user (who submitted a reference-deal batch decides who approves it). */
export async function userRole(db: Knex | Knex.Transaction, id: number): Promise<string | null> {
  const r = await db("users").where({ id }).first("role");
  return r ? String(r.role) : null;
}
