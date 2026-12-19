import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { OFFER_COLUMNS } from "../listings";
import { addMember, removeMember } from "./services/membershipService";

/**
 * 7h membership moves with the one-lister rules (SPEC §3.1, §40.1a; OR-0c PR 3b, owner request 2026-12-17): a member
 * who holds a sale and a rent of the SAME property (the second listing made by hand: one listing per property until
 * the exact-match link, PR 6) — both listings move together in one transaction, and the unique index and the exclusion constraint hold
 * before, during and after. Also: a member's own private listings (no organization) never move when they join or
 * leave an organization (SPEC §3: an earlier owner listing stays an owner listing).
 */

let db: Knex;
const ADMIN = { id: 0, role: "super_admin" as const };
const RENT = 990_101;
const PRIVATE_RENT = 990_102;

/** A rent listing next to listing `from`'s sale, on the same property, same holder and organization, pending. */
async function addRentNextTo(from: number, id: number) {
  const cols = OFFER_COLUMNS.filter((c) => !["listing_type", "rent_period", "status"].includes(c));
  await db.raw(
    `INSERT INTO listings (id, property_id, listing_purpose, listing_type, rent_period, status, ${cols.join(", ")})
     SELECT ?, property_id, 'annual_lease', 'rent', 'yearly', 'pending', ${cols.map((c) => `l.${c}`).join(", ")} FROM listings l WHERE l.id = ?`,
    [id, from],
  );
}

const rows = (ids: number[]) =>
  db("listings").whereIn("id", ids).orderBy("id").select("id", "property_id", "owner_id", "organization_id", "status", "transaction_kind", "lister_key") as Promise<
    Array<{ id: number; property_id: number; owner_id: number; organization_id: number | null; status: string; transaction_kind: string; lister_key: string }>
  >;

/** Both rules: no property with two active listings of one kind, none with two active listers. */
async function rulesHold() {
  const r = await db.raw<{ rows: { kinds: number; listers: number }[] }>(`
    SELECT
      (SELECT count(*)::int FROM (SELECT 1 FROM listings WHERE status IN ('pending','returned','published','reserved') GROUP BY property_id, transaction_kind HAVING count(*) > 1) a) AS kinds,
      (SELECT count(*)::int FROM (SELECT 1 FROM listings WHERE status IN ('pending','returned','published','reserved') GROUP BY property_id HAVING count(DISTINCT lister_key) > 1) b) AS listers`);
  expect(r.rows[0]).toEqual({ kinds: 0, listers: 0 });
}

const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  ADMIN.id = await userId("admin@aqar.test");
});

afterAll(async () => {
  await db("listings").whereIn("id", [RENT, PRIVATE_RENT]).delete();
  await db.destroy();
});

describe("membership moves keep a property's sale and rent together (one lister)", () => {
  it("removed member: both listings go to the chosen member; then a dormant organization's new member takes both", async () => {
    const agent1 = await userId("agent1@aqar.test");
    const agent2 = await userId("agent2@aqar.test");
    const newcomer = await userId("new.agent@aqar.test");
    const sale = await db("listings").where({ owner_id: agent1, status: "published", transaction_kind: "sale" }).whereNotNull("organization_id").orderBy("id").first("id", "organization_id");
    const org = sale.organization_id as number;
    await addRentNextTo(sale.id, RENT);
    const ids = [sale.id, RENT];
    const before = await rows(ids);
    expect(before.map((r) => [r.owner_id, r.transaction_kind, r.lister_key])).toEqual([
      [agent1, "sale", `o${org}`],
      [agent1, "annual_rent", `o${org}`],
    ]);
    expect(before[0]!.property_id).toBe(before[1]!.property_id);
    await rulesHold();

    // agent1 leaves: every listing they hold in the organization goes to agent2, both of this property included.
    await removeMember(db, ADMIN, org, { userId: agent1, reassignTo: agent2, reason: "Left the office" });
    let after = await rows(ids);
    expect(after.map((r) => [r.owner_id, r.status, r.organization_id, r.lister_key])).toEqual([
      [agent2, "published", org, `o${org}`],
      [agent2, "pending", org, `o${org}`],
    ]);
    await rulesHold();
    expect(await db("listings").where({ organization_id: org, owner_id: agent1 }).count({ n: "*" }).first()).toEqual({ n: "0" });

    // agent2 leaves too, nobody is left: the listings wait (held by a former member).
    await removeMember(db, ADMIN, org, { userId: agent2, reassignTo: null, reason: "Office closed" });
    expect((await rows(ids)).map((r) => r.owner_id)).toEqual([agent2, agent2]);

    // A new member joins the dormant organization: both listings of the property go to them, together.
    await db.transaction((trx) => addMember(trx, ADMIN, org, newcomer));
    after = await rows(ids);
    expect(after.map((r) => [r.owner_id, r.status, r.organization_id, r.lister_key])).toEqual([
      [newcomer, "published", org, `o${org}`],
      [newcomer, "pending", org, `o${org}`],
    ]);
    await rulesHold();
    // The lister lives on the listings only: the property has no owner or organization column (OR-0c PR 5a).
    const property = await db("properties").where({ id: before[0]!.property_id }).first();
    expect(Object.keys(property)).not.toContain("owner_id");
    expect(Object.keys(property)).not.toContain("organization_id");
  });

  it("a member's own private sale and rent of one property stay theirs when they join and leave an organization", async () => {
    const owner = await userId("owner1@aqar.test");
    const sale = await db("listings").where({ owner_id: owner, status: "published", transaction_kind: "sale" }).whereNull("organization_id").orderBy("id").first("id");
    await addRentNextTo(sale.id, PRIVATE_RENT);
    const ids = [sale.id, PRIVATE_RENT];
    const org = (await db("organizations").whereNotExists(db("organization_members").whereRaw("organization_id = organizations.id").whereNull("removed_at")).orderBy("id").first("id"))?.id as number | undefined;
    const target = org ?? ((await db("organizations").where({ kind: "company" }).orderBy("id").first("id")).id as number);
    const others = (await db("organization_members").where({ organization_id: target }).whereNull("removed_at").pluck("user_id")) as number[];

    await db.transaction((trx) => addMember(trx, ADMIN, target, owner));
    expect((await rows(ids)).map((r) => [r.owner_id, r.organization_id, r.lister_key])).toEqual([
      [owner, null, `u${owner}`],
      [owner, null, `u${owner}`],
    ]);
    await rulesHold();
    await removeMember(db, ADMIN, target, { userId: owner, reassignTo: others[0] ?? null, reason: "Left again" });
    expect((await rows(ids)).map((r) => [r.owner_id, r.organization_id])).toEqual([
      [owner, null],
      [owner, null],
    ]);
    await rulesHold();
  });
});
