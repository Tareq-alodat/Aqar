import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../db/seeds/01_dev_data";
import { createTestDb } from "../db/test/testDb";
import { listAuditEntries } from "./services/auditBrowserService";
import { recordAudit } from "./services/auditService";
import { countryReadiness, listCountriesWithReadiness, setCountryActive, updateSalesTaxRate, type CountryAdminError } from "./services/countryAdminService";
import { activeCountriesLegalProblems, clearLegalSettingsCache, getLegalSettings, legalSettingsHistory, updateLegalSettings } from "./services/legalSettingsService";
import { listingsTable } from "../db/test/listingSplit";

/**
 * Milestone 7g, the kernel's part (SPEC §2.1, §9): country legal settings in the database with history, the
 * readiness checklist (each module registers its checks; commission rules stay unmet until 10b), activation and
 * deactivation with a reason (audit + status history, the last active country cannot be deactivated), the sales-tax
 * rate on `countries`, and the audit browser's scope (a supervisor: their scope and their own actions).
 */

let db: Knex;
let superAdmin: { id: number; role: "super_admin" };
let supAmman: { id: number; role: "supervisor" };
let supRegions: { id: number; role: "supervisor" };

const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
const COMPLETE_JO = { nameAr: "شركة الذكاء العقاري", nameEn: "Aqar Intelligence", commercialRegistrationNumber: "12345", taxNumber: "1234567", salesTaxRegistered: true, dlsLicenseNumber: "DLS-1", extra: {} };

async function expectCode(p: Promise<unknown>, code: CountryAdminError["code"]) {
  await expect(p).rejects.toMatchObject({ code });
}

let legalBefore: Awaited<ReturnType<typeof getLegalSettings>>;
let rateBefore: number | null;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  superAdmin = { id: await userId("admin@aqar.test"), role: "super_admin" };
  supAmman = { id: await userId("sup.amman@aqar.test"), role: "supervisor" };
  supRegions = { id: await userId("sup.regions@aqar.test"), role: "supervisor" };
  clearLegalSettingsCache();
  legalBefore = await getLegalSettings(db, "JO");
  const c = await db("countries").where({ code: "JO" }).first("sales_tax_rate");
  rateBefore = c.sales_tax_rate === null ? null : Number(c.sales_tax_rate);
});
afterAll(async () => {
  // Leave Jordan as the other test files expect it: active, its legal record and rate as before.
  await db("countries").where({ code: "JO" }).update({ is_active: true, sales_tax_rate: rateBefore });
  await db("countries").whereNot({ code: "JO" }).update({ is_active: false });
  await db("country_legal_settings").where({ country_code: "JO" }).delete();
  if (legalBefore) {
    await db("country_legal_settings").insert({
      country_code: "JO",
      legal_name_ar: legalBefore.nameAr ?? null,
      legal_name_en: legalBefore.nameEn ?? null,
      cr_number: legalBefore.commercialRegistrationNumber ?? null,
      tax_number: legalBefore.taxNumber ?? null,
      sales_tax_registered: legalBefore.salesTaxRegistered ?? null,
      real_estate_license_number: legalBefore.dlsLicenseNumber ?? null,
      extra: JSON.stringify(legalBefore.extra ?? {}),
    });
  }
  clearLegalSettingsCache();
  await db.destroy();
});

describe("country legal settings (SPEC §2.1)", () => {
  it("only the super_admin edits them, with a reason; each change writes history and an audit entry with the values", async () => {
    await expect(updateLegalSettings(db, supAmman, "JO", COMPLETE_JO, "reason")).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateLegalSettings(db, superAdmin, "JO", COMPLETE_JO, "  ")).rejects.toMatchObject({ code: "reason_required" });
    const saved = await updateLegalSettings(db, superAdmin, "JO", COMPLETE_JO, "Registered the company details");
    expect(saved).toMatchObject({ nameEn: "Aqar Intelligence", taxNumber: "1234567", salesTaxRegistered: true });
    // The cache is cleared on save: the next read sees the new record.
    expect(await getLegalSettings(db, "JO")).toMatchObject({ commercialRegistrationNumber: "12345" });
    const history = await legalSettingsHistory(db, superAdmin, "JO");
    expect(history[0]).toMatchObject({ reason: "Registered the company details", changedBy: superAdmin.id, record: { nameEn: "Aqar Intelligence" } });
    const audit = await db("audit_log").where({ action: "country_legal_settings_changed" }).orderBy("id", "desc").first();
    expect(audit).toMatchObject({ actor_user_id: superAdmin.id, entity_type: "country", entity_id: "400", reason: "Registered the company details" });
    // Company details, not personal data: stored as values, not "[changed]".
    expect(JSON.stringify(audit.after)).toContain("Aqar Intelligence");
    await expect(updateLegalSettings(db, superAdmin, "JO", COMPLETE_JO, "again")).rejects.toMatchObject({ code: "no_change" });
  });

  it("history is append-only", async () => {
    await expect(db("country_legal_settings_history").update({ reason: "x" })).rejects.toThrow(/append-only/);
    await expect(db("country_legal_settings_history").delete()).rejects.toThrow(/append-only/);
  });

  it("an active country's record cannot be saved incomplete; the launch guard reads the record of every active country", async () => {
    await expect(updateLegalSettings(db, superAdmin, "JO", { ...COMPLETE_JO, taxNumber: undefined }, "drop the tax number")).rejects.toMatchObject({ code: "legal_incomplete", missing: ["taxNumber"] });
    expect(await activeCountriesLegalProblems(db)).toEqual([]);
    // An inactive country may be filled in over time; Saudi Arabia also needs its FAL licence (a country's own item).
    await updateLegalSettings(db, superAdmin, "SA", { nameEn: "Aqar Intelligence KSA", extra: {} }, "started");
    expect((await countryReadiness(db, "SA")).find((i) => i.item === "legal")?.met).toBe(false);
  });
});

describe("readiness checklist and activation (SPEC §2.1)", () => {
  it("lists the six items; commission rules stay unmet until milestone 10b", async () => {
    const items = await countryReadiness(db, "JO");
    expect(items.map((i) => i.item)).toEqual(["boundaries", "currency_phone", "legal", "commission_rules", "supervisors", "address_fields"]);
    expect(items.find((i) => i.item === "commission_rules")).toMatchObject({ met: false });
    expect(items.find((i) => i.item === "boundaries")?.met).toBe(true);
    expect(items.find((i) => i.item === "supervisors")?.met).toBe(true);
    expect(items.find((i) => i.item === "legal")?.met).toBe(true);
  });

  it("refuses activation while an item is unmet, server-side, and names the items", async () => {
    await expectCode(setCountryActive(db, superAdmin, "SA", true, "Launch"), "country_not_ready");
    expect((await db("countries").where({ code: "SA" }).first("is_active")).is_active).toBe(false);
  });

  it("only the super_admin; a reason is required", async () => {
    await expectCode(setCountryActive(db, supAmman, "JO", false, "x"), "forbidden");
    await expectCode(listCountriesWithReadiness(db, supAmman), "forbidden");
    await expectCode(setCountryActive(db, superAdmin, "JO", false, " "), "reason_required");
  });

  it("refuses to deactivate the last active country", async () => {
    await expectCode(setCountryActive(db, superAdmin, "JO", false, "Pause the market"), "last_active_country");
  });

  it("deactivation with another active country: status history, audit with the reason, public outputs follow is_active", async () => {
    await db("countries").where({ code: "KW" }).update({ is_active: true });
    const out = await setCountryActive(db, superAdmin, "JO", false, "Pause the market");
    expect(out).toMatchObject({ code: "JO", isActive: false });
    const sh = await db("status_history").where({ entity_type: "country", entity_id: 400 }).orderBy("id", "desc").first();
    expect(sh).toMatchObject({ from_status: "active", to_status: "inactive", actor_user_id: superAdmin.id, reason: "Pause the market" });
    const audit = await db("audit_log").where({ action: "country_deactivated", entity_id: 400 }).orderBy("id", "desc").first();
    expect(audit).toMatchObject({ actor_user_id: superAdmin.id, reason: "Pause the market" });
    // The search API answers 400 for an inactive country and the listing page 404 (covered in their tests); the data stays.
    expect(Number((await listingsTable(db).where({ country_code: "JO" }).count({ n: "*" }).first())!.n)).toBeGreaterThan(0);
    // Reactivating Jordan is refused while commission rules are unmet (10b), so the test restores it directly.
    await expectCode(setCountryActive(db, superAdmin, "JO", true, "Back"), "country_not_ready");
    await db("countries").where({ code: "JO" }).update({ is_active: true });
    await db("countries").where({ code: "KW" }).update({ is_active: false });
  });
});

describe("sales-tax rate on countries (SPEC §19.6)", () => {
  it("is a country setting, separate from the legal record's registration flag; audited", async () => {
    expect(await updateSalesTaxRate(db, superAdmin, "JO", 0.15, "Rate changed by law")).toBe(0.15);
    expect(Number((await db("countries").where({ code: "JO" }).first("sales_tax_rate")).sales_tax_rate)).toBe(0.15);
    const audit = await db("audit_log").where({ action: "country_settings_changed", entity_type: "country" }).orderBy("id", "desc").first();
    expect(audit.after).toMatchObject({ sales_tax_rate: 0.15 });
    await expectCode(updateSalesTaxRate(db, supAmman, "JO", 0.16, "x"), "forbidden");
    await expect(db("countries").where({ code: "JO" }).update({ sales_tax_rate: 1.5 })).rejects.toThrow(/countries_sales_tax_rate/);
  });
});

describe("audit browser (SPEC §9)", () => {
  it("the super_admin sees everything; IP hashes are never returned", async () => {
    await recordAudit(db, { actorUserId: superAdmin.id, action: "user_suspended", entityType: "user", entityId: supRegions.id, reason: "test", ipHash: "abc" });
    const { entries } = await listAuditEntries(db, superAdmin, { action: "user_suspended" });
    expect(entries.length).toBeGreaterThan(0);
    expect(JSON.stringify(entries)).not.toContain("abc");
    expect(entries[0]).not.toHaveProperty("ipHash");
  });

  it("a supervisor sees their own actions and entries for listings in their scope, nothing else", async () => {
    const inScope = (await listingsTable(db).where({ assigned_supervisor_id: supAmman.id }).first("id")).id as number;
    const outOfScope = (await listingsTable(db).where({ assigned_supervisor_id: supRegions.id }).first("id")).id as number;
    await recordAudit(db, { actorUserId: superAdmin.id, action: "listing_approved", entityType: "listing", entityId: inScope, reason: "in" });
    await recordAudit(db, { actorUserId: superAdmin.id, action: "listing_approved", entityType: "listing", entityId: outOfScope, reason: "out" });
    await recordAudit(db, { actorUserId: supAmman.id, action: "password_issued", entityType: "user", entityId: superAdmin.id, reason: "own" });
    const { entries } = await listAuditEntries(db, supAmman, {});
    const ids = entries.map((e) => `${e.entityType}:${e.entityId}`);
    expect(ids).toContain(`listing:${inScope}`);
    expect(ids).not.toContain(`listing:${outOfScope}`);
    expect(entries.some((e) => e.reason === "own")).toBe(true);
    // Country and legal entries are the super_admin's.
    expect(entries.some((e) => e.entityType === "country")).toBe(false);
    await expect(listAuditEntries(db, { id: 1, role: "owner" }, {})).rejects.toMatchObject({ code: "forbidden" });
  });
});
