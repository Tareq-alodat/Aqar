import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireSecrets } from "../kernel/env";
import { decrypt } from "../kernel/services/cryptoService";
import { findIdentifierMatches, getIdentifierScheme } from "../modules/listings";
import { verifyPassword } from "../kernel/services/passwordService";
import { createTestDb } from "./test/testDb";
import { DEV_PASSWORD, seed, TEST_SEED } from "./seeds/01_dev_data";
import { LISTING_ROWS_SQL, listingsTable } from "./test/listingSplit";

let db: Knex;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});
afterAll(async () => {
  await db.destroy();
});

const count = async (q: Knex.QueryBuilder) => Number((await q.count({ n: "*" }).first())?.n);

describe("dev seed (SPEC §17)", () => {
  it("refuses to run in production", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(seed(db)).rejects.toThrow(/production/);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it("creates 1 super_admin, 3 supervisors (one on leave), 2 agents in a verified company, 1 agent of an office in its grace period, 3 owners and 1 owner who registered as an agent", async () => {
    expect(await db("users").orderBy("role").pluck("role")).toEqual(["agent", "agent", "agent", "owner", "owner", "owner", "owner", "super_admin", "supervisor", "supervisor", "supervisor"]);
    // Every agent is an active member of an organization (SPEC §3.1), and the agents' listings belong to it.
    expect(await count(db("users as u").join("organization_members as m", "m.user_id", "u.id").where("u.role", "agent").whereNull("m.removed_at"))).toBe(3);
    expect((await db("organizations").first()).is_verified).toBe(true);
    expect(await count(listingsTable(db).where({ commission_payer_type: "agent" }).whereNull("organization_id"))).toBe(0);
    const admin = await db("users").where({ role: "super_admin" }).first();
    expect(await verifyPassword(DEV_PASSWORD, admin.password_hash)).toBe(true);
    expect(await count(db("users").where({ must_change_password: true }))).toBe(0);
    expect(await db("users").whereNotNull("agent_signup_at").pluck("email")).toEqual(["new.agent@aqar.test"]);
  });

  it("gives the supervisors work mobiles and scopes: Amman city, the other governorates, and Zarqa city (on leave)", async () => {
    const all = await db("supervisor_profiles as sp").join("users as u", "u.id", "sp.user_id").orderBy("u.email").select("u.id", "u.email", "sp.work_phone_e164", "sp.is_active");
    expect(all.map((s) => s.email)).toEqual(["sup.amman@aqar.test", "sup.leave@aqar.test", "sup.regions@aqar.test"]);
    const onLeave = all[1]!;
    const leave = await db("supervisor_leaves").where({ supervisor_id: onLeave.id }).first("backup_supervisor_id", db.raw("starts_on <= (now() AT TIME ZONE 'Asia/Amman')::date AND ends_on >= (now() AT TIME ZONE 'Asia/Amman')::date AS current"));
    expect(leave).toEqual({ backup_supervisor_id: all[2]!.id, current: true });
    const sups = [all[0]!, all[2]!];
    for (const s of sups) {
      expect(s.work_phone_e164).toMatch(/^\+9627\d{8}$/);
      expect(s.is_active).toBe(true);
    }
    const scope = (id: number) => db("supervisor_scopes as s").join("admin_areas as a", "a.id", "s.admin_area_id").where("s.supervisor_id", id).select("a.level", "a.name_ar", "a.id", "a.parent_id");
    const amman = await scope(sups[0].id);
    expect(amman.map((a) => [a.level, a.name_ar])).toEqual([["city", "عمان"]]);
    const regions = await scope(sups[1].id);
    const governorates = await db("admin_areas").where({ country_code: "JO", level: "governorate" }).pluck("id");
    expect(regions.every((a) => a.level === "governorate")).toBe(true);
    expect(regions).toHaveLength(governorates.length - 1);
    expect(regions.map((a) => a.id)).not.toContain(amman[0].parent_id);
  });

  it("assigns every seeded listing to the supervisor of its area, else the super_admin's queue", async () => {
    const rows = await listingsTable(db, "p")
      .leftJoin("admin_areas as a", "a.id", "p.admin_area_id")
      .select("p.id", "p.admin_area_id", "p.assigned_supervisor_id", "p.assigned_at");
    const [ammanSup] = await db("users").where({ email: "sup.amman@aqar.test" }).pluck("id");
    let amman = 0;
    for (const r of rows) {
      if (r.admin_area_id === null) {
        expect(r.assigned_supervisor_id).toBeNull();
        continue;
      }
      expect(r.assigned_supervisor_id === null).toBe(r.assigned_at === null);
      if (r.assigned_supervisor_id === ammanSup) amman++;
    }
    // The six seed neighbourhoods are in Amman city.
    expect(amman).toBeGreaterThanOrEqual(30);
    expect(await count(listingsTable(db).whereNotNull("admin_area_id").whereNull("assigned_supervisor_id"))).toBeLessThan(rows.length);
  });

  it("creates 40 published, 3 pending, 2 sold, 1 returned and 1 rejected listing", async () => {
    const byStatus = Object.fromEntries(
      (await db.raw<{ rows: Array<{ status: string; n: number }> }>(`SELECT status, count(*)::int AS n FROM (${LISTING_ROWS_SQL}) properties GROUP BY status`)).rows.map(
        (r) => [r.status, r.n],
      ),
    );
    expect(byStatus).toEqual({ published: 40, pending: 3, sold: 2, returned: 1, rejected: 1 });
  });

  it("seeds the moderation examples: submission times, the returned and rejected listings with history and notifications", async () => {
    const returned = await listingsTable(db).where({ status: "returned" }).first("id", "owner_id", "status_reason", "returned_fields", "returned_snapshot");
    expect(returned.status_reason).toBeTruthy();
    expect(returned.returned_fields).toEqual(["photos", "description"]);
    expect(Object.keys(returned.returned_snapshot).sort()).toEqual(["description", "photos"]);
    const rejected = await listingsTable(db).where({ status: "rejected" }).first("id", "status_reason");
    expect(rejected.status_reason).toBeTruthy();
    for (const id of [returned.id, rejected.id]) {
      expect(await db("status_history").where({ entity_type: "listing", entity_id: id }).orderBy("created_at").pluck("to_status")).toHaveLength(2);
      expect(await db("notifications").where({ entity_type: "listing", entity_id: id }).count({ n: "*" }).first()).toEqual({ n: "1" });
    }
    // Every pending listing has its submission in the history; one is overdue (over 48 h).
    const pending = await listingsTable(db).where({ status: "pending" }).pluck("id");
    const submitted = await db("status_history").whereIn("entity_id", pending).where({ to_status: "pending" }).select("entity_id", "created_at");
    expect(submitted).toHaveLength(3);
    expect(submitted.filter((s) => Date.now() - new Date(s.created_at).getTime() > 48 * 3_600_000)).toHaveLength(1);
  });

  it("flags one pending listing for location review (an open risk flag, SPEC §31)", async () => {
    const flagged = await db("listing_risk_flags as f")
      .join("listings as l", "l.id", "f.listing_id")
      .join("properties as p", "p.id", "l.property_id")
      .where({ "f.type": "location_review", "f.status": "open" })
      .select("l.status", "p.admin_area_id", "f.level", "f.source");
    expect(flagged).toEqual([{ status: "pending", admin_area_id: null, level: "warning", source: "auto" }]);
  });

  it("records accepted commission terms on every submitted listing, dated outside today's submission window", async () => {
    const rows = await listingsTable(db)
      .whereNot({ status: "draft" })
      .select("commission_payer_type", "commission_terms_version", db.raw("commission_terms_accepted_at < now() - interval '1 day' AS old"));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(["agent", "owner"]).toContain(r.commission_payer_type);
      expect(r.commission_terms_version).toBeTruthy();
      expect(r.old).toBe(true);
    }
  });

  it("covers the six seed neighbourhoods; every listing is approximate", async () => {
    const names = await listingsTable(db, "p").join("admin_areas as a", "a.id", "p.admin_area_id").distinct("a.name_ar").pluck("a.name_ar");
    for (const n of ["عبدون", "خلدا", "الصويفية", "الجبيهة", "دابوق", "تلاع العلي"]) expect(names).toContain(n);
    expect(await count(listingsTable(db).whereNot({ location_precision: "approximate" }))).toBe(0);
  });

  it("stores every public point 50–100 m from the true point; units share their building's point", async () => {
    // Units in a building (SPEC §4.3) carry the building's point: 50–100 m from its anchor (its first unit's pin).
    const r = await db.raw<{ rows: Array<{ location_precision: string; grouped: boolean; d: number; gd: number | null; same: boolean | null }> }>(
      `SELECT p.location_precision, p.location_group_id IS NOT NULL AS grouped, ST_Distance(p.point, p.display_point) AS d,
              ST_Distance(g.anchor_point, g.display_point) AS gd, ST_Equals(p.display_point::geometry, g.display_point::geometry) AS same
         FROM (${LISTING_ROWS_SQL}) p LEFT JOIN location_groups g ON g.id = p.location_group_id`,
    );
    expect(r.rows.some((row) => row.grouped)).toBe(true);
    for (const row of r.rows) {
      expect(row.location_precision).toBe("approximate");
      const d = row.grouped ? row.gd! : row.d;
      expect(d).toBeGreaterThanOrEqual(49);
      expect(d).toBeLessThanOrEqual(101);
      if (row.grouped) expect(row.same).toBe(true);
    }
  });

  it("prices in JOD with no plaintext phones stored", async () => {
    expect(await listingsTable(db).distinct("currency").pluck("currency")).toEqual(["JOD"]);
    const { encryptionKey } = requireSecrets();
    const rows = await listingsTable(db).select("owner_phone_encrypted");
    for (const r of rows) {
      expect(r.owner_phone_encrypted).not.toMatch(/\+962/);
      expect(decrypt(r.owner_phone_encrypted, encryptionKey)).toMatch(/^\+9627\d{8}$/);
    }
  });

  it("creates the five contact number scopes", async () => {
    expect((await db("contact_numbers").orderBy("scope").pluck("scope")).sort()).toEqual(
      ["admin_area", "admin_area", "country", "global", "property"].sort(),
    );
  });

  describe("property identifiers", () => {
    it("has two verified identifiers with DLS checks, and one legacy row flagged for DLS numbers (SPEC §2.4)", async () => {
      expect(await count(db("property_identifiers").whereNotNull("verified_at"))).toBe(2);
      expect(await count(db("property_identifier_dls_checks"))).toBe(2);
      expect(await count(db("property_identifiers").where({ needs_dls_numbers: true }))).toBe(1);
    });

    it("detects the duplicate typed with different digits and letters", async () => {
      const scheme = (await getIdentifierScheme(db, "jo_land_parcel"))!;
      const rows = await db("property_identifiers").where({ needs_dls_numbers: false }).orderBy("property_id").select("property_id", "value", "value_normalized");
      const [, dupA, dupB] = rows;
      expect(dupA.value).not.toBe(dupB.value);
      expect(dupA.value_normalized).toBe(dupB.value_normalized);
      const matches = await findIdentifierMatches(db, {
        countryCode: "JO",
        scheme,
        valueNormalized: dupA.value_normalized,
        excludePropertyId: dupA.property_id,
      });
      expect(matches.duplicates.map((m) => m.property_id)).toEqual([dupB.property_id]);
      expect(matches.sameBuilding).toEqual([]);
    });

    it("reports apartments in the same parcel as same-building, not duplicates", async () => {
      const scheme = (await getIdentifierScheme(db, "jo_land_parcel"))!;
      const flats = await db("property_identifiers").whereLike("value_normalized", "018501200400456/%").orderBy("property_id").select("property_id", "value_normalized");
      // Apartments 4 and 7 (published), 9 and a pending duplicate of 4.
      expect(flats.map((f) => f.value_normalized)).toEqual(["018501200400456/4", "018501200400456/7", "018501200400456/9", "018501200400456/4"]);
      const seven = flats[1]!;
      const matches = await findIdentifierMatches(db, { countryCode: "JO", scheme, valueNormalized: seven.value_normalized, excludePropertyId: seven.property_id });
      expect(matches.duplicates).toEqual([]);
      expect(matches.sameBuilding.map((m) => m.property_id)).toEqual([flats[0]!.property_id, flats[2]!.property_id, flats[3]!.property_id]);
      const four = await findIdentifierMatches(db, { countryCode: "JO", scheme, valueNormalized: flats[0]!.value_normalized, excludePropertyId: flats[0]!.property_id });
      expect(four.duplicates.map((m) => m.property_id)).toEqual([flats[3]!.property_id]);
    });
  });
});
