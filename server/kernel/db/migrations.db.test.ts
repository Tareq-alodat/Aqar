import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as C from "../../../app/kernel/shared/constants";
import * as T from "../../../app/modules/listings/propertyTypes";
import { callingCode, isPhoneCountry } from "../../../app/kernel/shared/phone";
import { createTestDb } from "../../db/test/testDb";
import { insertTestListing, stepDownListingSplit, stepUpListingSplit } from "../../db/test/listingSplit";
import { truncateForDev } from "./devTruncate";

let db: Knex;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db.destroy();
});

/** Allowed values of a `col IN (...)` CHECK constraint, read from the catalog. */
async function checkValues(table: string, column: string): Promise<string[]> {
  const r = await db.raw<{ rows: Array<{ def: string }> }>(
    `SELECT pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = ? AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE ?
        -- listings' title and price rules also test status against a list: take the value-list check itself.
        AND (c.conname = ? OR NOT EXISTS (SELECT 1 FROM pg_constraint o WHERE o.conrelid = c.conrelid AND o.conname = ?))`,
    [table, `%(${column} = ANY%`, `${table}_${column}_check`, `${table}_${column}_check`],
  );
  expect(r.rows, `${table}.${column} CHECK`).toHaveLength(1);
  return [...r.rows[0]!.def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!).sort();
}

describe("migrations", () => {
  it("roll all the way back to PostGIS and up again", async () => {
    const [, pending0] = (await db.migrate.list()) as [unknown[], unknown[]];
    expect(pending0).toHaveLength(0);
    // Seeded supervisors have no pre-7a role, so the 7a rollback refuses while they exist (tested below).
    await truncateForDev(db, ["users", "properties"]);
    // Down to just after enable_postgis (its own down can't drop extensions other images add).
    for (;;) {
      const [done] = (await db.migrate.list()) as [Array<{ name: string }>, unknown[]];
      if (done.length <= 1) break;
      await db.migrate.down();
    }
    expect(await db.schema.hasTable("properties")).toBe(false);
    expect(await db.schema.hasTable("countries")).toBe(false);
    await db.migrate.latest();
    expect(await db.schema.hasTable("property_identifiers")).toBe(true);
  });

  it("refuse to roll back the supervisor model while supervisor accounts exist", async () => {
    await db("users").insert({ email: "rollback-sup@aqar.test", name: "S", password_hash: "x", role: "supervisor" });
    // Called directly: later migrations may sit on top of it. It refuses before changing anything.
    const supervisorModel = await import("./migrations/20261129000100_supervisor_model");
    await expect(supervisorModel.down(db)).rejects.toThrow(/supervisor or financier/);
    expect(await db.schema.hasTable("audit_log")).toBe(true);
    await truncateForDev(db, ["users", "properties"]);
  });

  it("map the five old categories to the taxonomy, flagging guesses for review (SPEC §4.1)", async () => {
    const taxonomy = await import("./migrations/20261205000100_property_taxonomy");
    // The review flag columns moved to listing_risk_flags in 7e-risk: bring them back around this test.
    const riskFlags = await import("./migrations/20261216000100_listing_risk_flags");
    // OR-0a's listing_id sits on listing_risk_flags: step it back first and forward last.
    await stepDownListingSplit(db);
    await riskFlags.down(db);
    await taxonomy.down(db);
    const [u] = await db("users").insert({ email: "taxonomy@aqar.test", name: "T", password_hash: "x", role: "owner" }).returning("id");
    const base = { owner_id: u.id, country_code: "JO", listing_type: "sale", status: "draft" };
    const ids: Record<string, number> = {};
    for (const category of ["house", "apartment", "land", "villa", "commercial"]) {
      const [row] = await db("properties").insert({ ...base, category }).returning("id");
      ids[category] = row.id;
    }
    await taxonomy.up(db);
    const rows = await db("properties").whereIn("id", Object.values(ids)).orderBy("id").select("property_type", "land_zoning", "needs_type_review");
    expect(rows).toEqual([
      { property_type: "house", land_zoning: null, needs_type_review: false },
      { property_type: "apartment", land_zoning: null, needs_type_review: false },
      { property_type: "land", land_zoning: "other", needs_type_review: true },
      { property_type: "villa", land_zoning: null, needs_type_review: false },
      { property_type: "shop", land_zoning: null, needs_type_review: true },
    ]);
    // Zoning only on land, style only on apartments.
    await expect(db("properties").where({ id: ids.villa }).update({ land_zoning: "other" })).rejects.toThrow(/land_zoning_land/);
    await expect(db("properties").where({ id: ids.villa }).update({ apartment_style: "roof" })).rejects.toThrow(/apartment_style_apartment/);
    await db("properties").whereIn("id", Object.values(ids)).delete();
    await riskFlags.up(db);
    await stepUpListingSplit(db);
    await truncateForDev(db, ["users", "properties"]);
  });

  it("move the location and type review columns into open risk flags, with their history, and back (SPEC §31)", async () => {
    const riskFlags = await import("./migrations/20261216000100_listing_risk_flags");
    await stepDownListingSplit(db);
    await riskFlags.down(db);
    const [u] = await db("users").insert({ email: "risk-migration@aqar.test", name: "R", password_hash: "x", role: "owner" }).returning("id");
    const base = { owner_id: u.id, country_code: "JO", listing_type: "sale", property_type: "house" };
    // Returned: not a draft, and allowed without a pin, title or price.
    const returned = { status: "returned", status_reason: "fix", returned_fields: ["price"], owner_phone_encrypted: "x", owner_phone_hash: "x" };
    const insert = async (extra: object) => (await db("properties").insert({ ...base, ...extra }).returning("id"))[0].id as number;
    const ids = {
      returnedLocation: await insert({ ...returned, needs_location_review: true }),
      draftLocation: await insert({ status: "draft", needs_location_review: true }),
      draftType: await insert({ status: "draft", needs_type_review: true }),
      clean: await insert(returned),
    };
    await riskFlags.up(db);
    expect(await db.schema.hasColumn("properties", "needs_location_review")).toBe(false);
    expect(await db.schema.hasColumn("properties", "needs_type_review")).toBe(false);
    const flags = await db("listing_risk_flags").whereIn("property_id", Object.values(ids)).orderBy("property_id").select("id", "property_id", "type", "level", "source", "status", "raised_by");
    expect(flags.map(({ id: _id, ...f }) => f)).toEqual([
      { property_id: ids.returnedLocation, type: "location_review", level: "warning", source: "auto", status: "open", raised_by: null },
      { property_id: ids.draftType, type: "type_review", level: "warning", source: "auto", status: "open", raised_by: null },
    ]);
    const history = await db("status_history").where({ entity_type: "listing_risk_flag" }).whereIn("entity_id", flags.map((f) => f.id)).select("from_status", "to_status", "reason");
    expect(history).toEqual([
      { from_status: null, to_status: "open", reason: "migrated" },
      { from_status: null, to_status: "open", reason: "migrated" },
    ]);
    // One open flag per listing and type; staff flags need a reason; a decision needs a reason.
    await expect(db("listing_risk_flags").insert({ property_id: ids.returnedLocation, type: "location_review", level: "warning", source: "auto" })).rejects.toThrow(/listing_risk_flags_one_open/);
    await expect(db("listing_risk_flags").insert({ property_id: ids.clean, type: "staff_concern", level: "danger", source: "staff", raised_by: u.id })).rejects.toThrow(/listing_risk_flags_staff_raise/);
    await expect(db("listing_risk_flags").where({ id: flags[0].id }).update({ status: "resolved", decided_at: db.fn.now() })).rejects.toThrow(/listing_risk_flags_decision_reason/);
    await expect(db("listing_risk_flags").insert({ property_id: ids.clean, type: "price_below_admin_value", level: "danger", source: "auto", details: JSON.stringify([1]) })).rejects.toThrow(/details_object/);

    await riskFlags.down(db);
    expect(await db("properties").whereIn("id", Object.values(ids)).orderBy("id").select("needs_location_review", "needs_type_review")).toEqual([
      { needs_location_review: true, needs_type_review: false },
      { needs_location_review: false, needs_type_review: false },
      { needs_location_review: false, needs_type_review: true },
      { needs_location_review: false, needs_type_review: false },
    ]);
    await db("properties").whereIn("id", Object.values(ids)).delete();
    await riskFlags.up(db);
    await stepUpListingSplit(db);
    await truncateForDev(db, ["users", "properties"]);
  });

  it("turn companies into organizations with their agents as members and their listings (SPEC §3.1), and back", async () => {
    const organizations = await import("./migrations/20261218000100_organizations");
    await truncateForDev(db, ["users", "properties"]);
    // The listing columns it moves are frozen on properties since OR-0c PR 4: step the split back around it.
    await stepDownListingSplit(db);
    let down = false;
    try {
      await organizations.down(db);
      down = true;
      expect(await db.schema.hasTable("companies")).toBe(true);
      const [office] = await db("companies").insert({ name_ar: "مكتب", slug: "mig-office", kind: "individual", license_number: "MIG-1" }).returning("id");
      const [company] = await db("companies").insert({ name_ar: "شركة", slug: "mig-company", kind: "company", license_number: "MIG-2" }).returning("id");
      const user = async (email: string, role: string, companyId: number | null) =>
        (await db("users").insert({ email, name: email, password_hash: "x", role, company_id: companyId }).returning("id"))[0].id as number;
      const reviewer = await user("mig-sup@aqar.test", "super_admin", null);
      const a1 = await user("mig-a1@aqar.test", "agent", office.id);
      const a2 = await user("mig-a2@aqar.test", "agent", office.id);
      const owner = await user("mig-owner@aqar.test", "owner", null);
      // a1 was approved by a reviewer: that is their joining date and who added them.
      const [area] = await db("admin_areas")
        .insert({
          country_code: "JO", level: "governorate", name_ar: "منطقة", name_en: "Area", slug: "mig-area", source: "manual",
          boundary: db.raw("ST_GeogFromText('MULTIPOLYGON(((35 31,35.1 31,35.1 31.1,35 31.1,35 31)))')"),
          centroid: db.raw("ST_GeogFromText('POINT(35.05 31.05)')"),
        })
        .returning("id");
      await db("agent_applications").insert({
        kind: "registration", user_id: a1, applicant_type: "individual", company_name_ar: "مكتب", license_number: "MIG-1", license_expires_on: "2030-01-01",
        contact_phone_encrypted: "x", contact_phone_hash: "x", office_admin_area_id: area.id, status: "approved",
        company_id: office.id, decided_by: reviewer, decided_at: "2026-12-01T10:00:00Z", submitted_at: "2026-11-30T10:00:00Z",
      });
      const base = { country_code: "JO", listing_type: "sale", property_type: "house", status: "draft" };
      const listing = async (ownerId: number, payer: string | null) => (await db("properties").insert({ ...base, owner_id: ownerId, commission_payer_type: payer }).returning("id"))[0].id as number;
      const agentListing = await listing(a1, "agent");
      const draftOfAgent = await listing(a2, null);
      const ownerListingOfAgent = await listing(a2, "owner");
      const ownerListing = await listing(owner, "owner");

      await organizations.up(db);
      down = false;
      expect(await db.schema.hasTable("companies")).toBe(false);
      expect(await db.schema.hasColumn("users", "company_id")).toBe(false);
      expect(await db("organizations").whereIn("id", [office.id, company.id]).orderBy("id").select("id", "kind")).toEqual([
        { id: office.id, kind: "office" },
        { id: company.id, kind: "company" },
      ]);
      // Members, no roles, no owner: a company with no agent has no members.
      const members = await db("organization_members").orderBy("user_id").select("organization_id", "user_id", "added_by", "removed_at", db.raw("to_char(joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS joined"));
      expect(members).toEqual([
        { organization_id: office.id, user_id: a1, added_by: reviewer, removed_at: null, joined: "2026-12-01" },
        { organization_id: office.id, user_id: a2, added_by: null, removed_at: null, joined: expect.any(String) },
      ]);
      expect(await db("properties").whereIn("id", [agentListing, draftOfAgent, ownerListingOfAgent, ownerListing]).orderBy("id").pluck("organization_id")).toEqual([office.id, office.id, null, null]);
      expect(await db("agent_applications").where({ user_id: a1 }).first("organization_id")).toEqual({ organization_id: office.id });
      // At most one active membership per user.
      await expect(db("organization_members").insert({ organization_id: company.id, user_id: a1 })).rejects.toThrow(/organization_members_one_active/);
      await expect(db("organizations").where({ id: office.id }).update({ kind: "individual" })).rejects.toThrow(/organizations_kind/);

      await organizations.down(db);
      down = true;
      expect(await db("users").whereIn("id", [a1, a2, owner]).orderBy("id").pluck("company_id")).toEqual([office.id, office.id, null]);
      expect(await db("companies").where({ id: office.id }).first("kind")).toEqual({ kind: "individual" });
      await organizations.up(db);
      down = false;
      await db("properties").whereIn("id", [agentListing, draftOfAgent, ownerListingOfAgent, ownerListing]).delete();
      await truncateForDev(db, ["users", "organizations", "agent_applications", "properties"]);
      await db("admin_areas").where({ id: area.id }).delete();
    } finally {
      // Never leave the schema rolled back for the tests that follow.
      if (down) await organizations.up(db);
      await stepUpListingSplit(db);
    }
  });

  it("rename partner_offices.company_id to organization_id with its key and index (SPEC §28.9), and back", async () => {
    const partnerOffices = await import("./migrations/20261218000200_partner_offices_organization");
    await db.raw("TRUNCATE market_transactions, market_transaction_batches, partner_offices RESTART IDENTITY CASCADE");
    const [area] = await db("admin_areas")
      .insert({
        country_code: "JO", level: "governorate", name_ar: "منطقة", name_en: "Area", slug: "mig-po-area", source: "manual",
        boundary: db.raw("ST_GeogFromText('MULTIPOLYGON(((35 31,35.1 31,35.1 31.1,35 31.1,35 31)))')"),
        centroid: db.raw("ST_GeogFromText('POINT(35.05 31.05)')"),
      })
      .returning("id");
    const [org] = await db("organizations").insert({ name_ar: "مكتب", slug: "mig-po-org", kind: "office", license_number: "MIG-PO-1" }).returning("id");
    const [creator] = await db("users").insert({ email: "mig-po@aqar.test", name: "x", password_hash: "x", role: "super_admin" }).returning("id");
    const office = { country_code: "JO", name_ar: "مكتب شريك", office_admin_area_id: area.id, created_by: creator.id };
    const constraintNames = async () =>
      (await db.raw("SELECT conname FROM pg_constraint WHERE conrelid = 'partner_offices'::regclass AND contype = 'f'")).rows.map((r: { conname: string }) => r.conname) as string[];
    const indexExists = async (name: string) => (await db.raw("SELECT to_regclass(?) AS r", [name])).rows[0].r !== null;
    let down = false;
    try {
      // Up (the state the tests run in): the column, key and index carry the new names.
      expect(await db.schema.hasColumn("partner_offices", "organization_id")).toBe(true);
      expect(await db.schema.hasColumn("partner_offices", "company_id")).toBe(false);
      expect(await constraintNames()).toContain("partner_offices_organization_id_foreign");
      expect(await indexExists("partner_offices_organization")).toBe(true);
      const [linked] = await db("partner_offices").insert({ ...office, organization_id: org.id }).returning("id");
      // One partner office per organization; the key still points at organizations.
      await expect(db("partner_offices").insert({ ...office, organization_id: org.id })).rejects.toThrow(/partner_offices_organization/);
      await expect(db("partner_offices").insert({ ...office, organization_id: 2_000_000_000 })).rejects.toThrow(/partner_offices_organization_id_foreign/);

      await partnerOffices.down(db);
      down = true;
      expect(await db.schema.hasColumn("partner_offices", "organization_id")).toBe(false);
      expect(await db("partner_offices").where({ id: linked.id }).first("company_id")).toEqual({ company_id: org.id });
      expect(await constraintNames()).toContain("partner_offices_company_id_foreign");
      expect(await indexExists("partner_offices_company")).toBe(true);
      expect(await indexExists("partner_offices_organization")).toBe(false);

      await partnerOffices.up(db);
      down = false;
      expect(await db("partner_offices").where({ id: linked.id }).first("organization_id")).toEqual({ organization_id: org.id });
    } finally {
      if (down) await partnerOffices.up(db);
      await db.raw("TRUNCATE market_transactions, market_transaction_batches, partner_offices RESTART IDENTITY CASCADE");
      await db("organizations").where({ id: org.id }).delete();
      await truncateForDev(db, ["users", "properties"]);
      await db("admin_areas").where({ id: area.id }).delete();
    }
  });

  it("insert the reference data", async () => {
    expect(await db("countries").orderBy("code").pluck("code")).toEqual(["AE", "DE", "EG", "JO", "KW", "SA"]);
    expect(await db("countries").where({ is_active: true }).pluck("code")).toEqual(["JO"]);
    const jordan = await db("country_address_fields").where({ country_code: "JO" }).orderBy("position").pluck("field_key");
    expect(jordan).toEqual(["governorate", "city", "area", "street", "building_number", "apartment_number", "jo_land_parcel"]);
    expect(jordan).not.toContain("floor");
  });
});

describe("CHECK constraints match the kernel constants and the listings taxonomy", () => {
  it.each([
    ["listings", "status", C.LISTING_STATUSES],
    ["properties", "property_type", T.PROPERTY_TYPES],
    ["properties", "land_zoning", T.LAND_ZONINGS],
    ["properties", "apartment_style", T.APARTMENT_STYLES],
    ["listings", "listing_type", C.LISTING_TYPES],
    ["listings", "rent_period", C.RENT_PERIODS],
    ["properties", "furnished", C.FURNISHED_OPTIONS],
    ["properties", "location_precision", C.LOCATION_PRECISIONS],
    ["listings", "offers_visibility", C.OFFERS_VISIBILITIES],
    ["listings", "commission_payer_type", C.COMMISSION_PAYER_TYPES],
    ["users", "role", C.ROLES],
    ["users", "status", C.USER_STATUSES],
    ["address_fields", "kind", C.ADDRESS_FIELD_KINDS],
    ["country_address_fields", "visibility", C.ADDRESS_VISIBILITIES],
    ["admin_areas", "source", C.BOUNDARY_SOURCES],
    ["contact_numbers", "scope", C.CONTACT_SCOPES],
  ] as const)("%s.%s", async (table, column, values) => {
    expect(await checkValues(table, column)).toEqual([...values].sort());
  });
});

describe("phones", () => {
  it("every market's countries.phone_prefix is its international dialling code", async () => {
    const rows = (await db("countries").orderBy("code").select("code", "phone_prefix")) as Array<{ code: string; phone_prefix: string }>;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(isPhoneCountry(r.code.trim())).toBe(true);
      expect(r.phone_prefix).toBe(callingCode(r.code.trim() as "JO"));
    }
  });

  it.each([
    ["users", "phone_hash"],
    ["listings", "owner_phone_hash"],
  ])("indexes %s.%s", async (table, column) => {
    const r = await db.raw<{ rows: Array<{ indexdef: string }> }>("SELECT indexdef FROM pg_indexes WHERE tablename = ?", [table]);
    expect(r.rows.some((i) => i.indexdef.endsWith(`(${column})`))).toBe(true);
  });
});

describe("listing and property constraints (a listing written through the listings module, OR-0c PR 4)", () => {
  let owner: number;
  beforeAll(async () => {
    const [u] = await db("users").insert({ email: "constraints@aqar.test", password_hash: "x", name: "T" }).returning("id");
    owner = u.id;
  });

  const draft = (extra: Record<string, unknown> = {}) => ({
    owner_id: owner,
    country_code: "JO",
    property_type: "land",
    listing_type: "sale",
    ...extra,
  });

  it("sets currency from the country, ignoring input", async () => {
    const ref = await insertTestListing(db, draft({ currency: "USD" }));
    expect((await db("listings").where({ id: ref.id }).first("currency")).currency).toBe("JOD");
  });

  it.each([
    ["rent without rent_period", { listing_type: "rent" }],
    ["rent_period on a sale", { rent_period: "monthly" }],
    ["unknown status", { status: "deleted" }],
    ["published without location, price or phone", { status: "published", title_ar: "x", published_at: new Date() }],
    ["negative price", { price: -1 }],
    // EWKT, not db.raw(): it.each tables are built before beforeAll creates db.
    ["point without display_point", { point: "SRID=4326;POINT(35.9 31.9)" }],
    ["address that is not an object", { address: JSON.stringify(["x"]) }],
    ["rejected without a reason", { status: "rejected" }],
  ])("rejects %s", async (_, extra) => {
    await expect(insertTestListing(db, draft(extra))).rejects.toThrow(/violates/);
  });

  it("accepts an exchange listing without a price", async () => {
    await expect(
      insertTestListing(
        db,
        draft({
          listing_type: "exchange",
          status: "pending",
          title_ar: "أرض للبدل",
          point: db.raw("ST_SetSRID(ST_MakePoint(35.9, 31.9), 4326)::geography"),
          display_point: db.raw("ST_SetSRID(ST_MakePoint(35.9, 31.9), 4326)::geography"),
          owner_phone_encrypted: "v1:x:y:z",
          owner_phone_hash: "h",
        }),
      ),
    ).resolves.toBeDefined();
  });

  it("enforces one identifier per scheme per listing", async () => {
    const p = await insertTestListing(db, draft());
    const row = { property_id: p.property_id, country_code: "JO", scheme: "jo_land_parcel", value: "1/2/3/4", value_normalized: "000100200000004" };
    await db("property_identifiers").insert(row);
    await expect(db("property_identifiers").insert(row)).rejects.toThrow(/unique/);
  });

  it("checks contact number scope targets", async () => {
    await expect(db("contact_numbers").insert({ phone_number: "+96265000009", scope: "country" })).rejects.toThrow(/violates/);
    await expect(
      db("contact_numbers").insert({ phone_number: "+96265000009", scope: "global", country_code: "JO" }),
    ).rejects.toThrow(/violates/);
    await expect(db("contact_numbers").insert({ phone_number: "+96265000009", scope: "global" })).resolves.toBeDefined();
  });

  it("treats emails case-insensitively", async () => {
    await expect(db("users").insert({ email: "CONSTRAINTS@aqar.test", password_hash: "x", name: "T" })).rejects.toThrow(/unique/);
  });

  afterAll(async () => {
    await truncateForDev(db, ["contact_numbers", "property_identifiers", "listings", "properties", "users"]);
  });
});

describe("commission rate (SPEC §19, terms 2026-12-v1)", () => {
  it("countries: default 1 % under a 5 % cap; a rate must be > 0 and ≤ the cap", async () => {
    expect(await db("countries").where({ code: "JO" }).first("commission_rate", "commission_rate_max")).toEqual({ commission_rate: "0.0100", commission_rate_max: "0.0500" });
    await expect(db("countries").where({ code: "JO" }).update({ commission_rate: 0.06 })).rejects.toThrow(/countries_commission_rate/);
    await expect(db("countries").where({ code: "JO" }).update({ commission_rate: 0 })).rejects.toThrow(/countries_commission_rate/);
    await expect(db("countries").where({ code: "JO" }).update({ commission_rate_max: 1 })).rejects.toThrow(/countries_commission_rate/);
  });

  it("listings: the rate is stored exactly when terms were accepted", async () => {
    const [u] = await db("users").insert({ email: "rate-check@aqar.test", name: "R", password_hash: "x" }).returning("id");
    const base = { owner_id: u.id, country_code: "JO", property_type: "land", listing_type: "exchange", status: "draft" };
    try {
      await expect(insertTestListing(db, { ...base, commission_rate: 0.01 })).rejects.toThrow(/listings_commission_rate/);
      await expect(
        insertTestListing(db, { ...base, commission_terms_version: "2026-12-v1", commission_terms_accepted_at: db.fn.now() }),
      ).rejects.toThrow(/listings_commission_rate/);
      await expect(
        insertTestListing(db, { ...base, commission_terms_version: "2026-12-v1", commission_terms_accepted_at: db.fn.now(), commission_rate: 0 }),
      ).rejects.toThrow(/listings_commission_rate/);
      await expect(
        insertTestListing(db, { ...base, commission_terms_version: "2026-12-v1", commission_terms_accepted_at: db.fn.now(), commission_rate: 0.01 }),
      ).resolves.toBeDefined();
    } finally {
      await truncateForDev(db, ["listings", "properties", "users"]);
    }
  });
});
