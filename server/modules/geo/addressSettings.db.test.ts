import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { syncListings } from "../../db/test/listingCopy";
import { createTestDb } from "../../db/test/testDb";
import { boundaryOverview, getAddressSettings, updateAddressSettings, type AddressFieldInput, type AddressSettingsView } from "./services/geoAdminService";
import { getTenureOptions, updateTenureOptions } from "../../kernel";

/**
 * Milestone 7g: the address-field settings screen (SPEC §2.3, §9). Area levels are locked once the country has
 * boundaries; identifiers are always admin_only; a field cannot be made more public once a listing has a value in
 * it; every change is audited with a reason. Also the tenure values a country offers (SPEC §4.1) and the boundaries
 * viewer's counts (super_admin only).
 */

let db: Knex;
let superAdmin: { id: number; role: "super_admin" };
let saved: Array<Record<string, unknown>>;
let tenureBefore: string[];

const toInput = (v: AddressSettingsView): AddressFieldInput[] =>
  v.fields.map((f) => ({ key: f.key, active: f.active, position: f.position ?? 0, isRequired: f.isRequired, visibility: f.visibility, mapMinZoom: f.mapMinZoom }));

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  superAdmin = { id: (await db("users").where({ email: "admin@aqar.test" }).first("id")).id, role: "super_admin" };
  saved = await db("country_address_fields").where({ country_code: "JO" }).select("*");
  tenureBefore = await getTenureOptions(db, "JO");
});
afterAll(async () => {
  await db("country_address_fields").where({ country_code: "JO" }).delete();
  if (saved.length) await db("country_address_fields").insert(saved);
  await db("countries").where({ code: "JO" }).update({ tenure_options: tenureBefore });
  await db.destroy();
});

describe("address-field settings (SPEC §2.3)", () => {
  it("super_admin only, with a reason; refuses no change", async () => {
    const sup = { id: (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id, role: "supervisor" as const };
    await expect(getAddressSettings(db, sup, "JO")).rejects.toMatchObject({ code: "forbidden" });
    const view = await getAddressSettings(db, superAdmin, "JO");
    expect(view.areaLevelsLocked).toBe(true);
    await expect(updateAddressSettings(db, superAdmin, "JO", toInput(view), " ")).rejects.toMatchObject({ code: "reason_required" });
    await expect(updateAddressSettings(db, superAdmin, "JO", toInput(view), "nothing")).rejects.toMatchObject({ code: "no_change" });
  });

  it("locks the area levels once the country has boundaries", async () => {
    const view = await getAddressSettings(db, superAdmin, "JO");
    const level = view.fields.find((f) => f.kind === "admin_area" && f.active)!;
    const input = toInput(view).map((i) => (i.key === level.key ? { ...i, active: false } : i));
    await expect(updateAddressSettings(db, superAdmin, "JO", input, "drop a level")).rejects.toMatchObject({ code: "area_levels_locked" });
  });

  it("keeps identifiers admin_only whatever is sent", async () => {
    const view = await getAddressSettings(db, superAdmin, "JO");
    const ident = view.fields.find((f) => f.kind === "identifier" && f.active);
    if (!ident) return;
    const text = view.fields.find((f) => f.kind === "text")!;
    const input = toInput(view).map((i) => (i.key === ident.key ? { ...i, visibility: "public" as const } : i.key === text.key ? { ...i, isRequired: !i.isRequired } : i));
    const out = await updateAddressSettings(db, superAdmin, "JO", input, "try to publish identifiers");
    expect(out.fields.find((f) => f.key === ident.key)!.visibility).toBe("admin_only");
    expect(await db("audit_log").where({ action: "address_fields_changed" }).orderBy("id", "desc").first()).toMatchObject({ actor_user_id: superAdmin.id, entity_type: "country", reason: "try to publish identifiers" });
  });

  it("refuses to make a field more public once a listing has a value in it", async () => {
    const view = await getAddressSettings(db, superAdmin, "JO");
    const field = view.fields.find((f) => (f.kind === "text" || f.kind === "number") && f.active && f.visibility !== "public");
    if (!field) return;
    const listing = (await db("properties").where({ country_code: "JO" }).first("id", "address")) as { id: number; address: Record<string, string> };
    await db("properties").where({ id: listing.id }).update({ address: JSON.stringify({ ...listing.address, [field.key]: "12" }) });
    const input = toInput(view).map((i) => (i.key === field.key ? { ...i, visibility: "public" as const } : i));
    await expect(updateAddressSettings(db, superAdmin, "JO", input, "widen")).rejects.toMatchObject({ code: "visibility_widen_has_values", fields: [field.key] });
    await db("properties").where({ id: listing.id }).update({ address: JSON.stringify(listing.address) });
    await syncListings(db, [listing.id]); // a direct write: copy it as the listings module would (OR-0a)
  });
});

describe("tenure values and boundaries viewer", () => {
  it("the country's tenure values: a subset of the four, audited", async () => {
    expect(await updateTenureOptions(db, superAdmin, "JO", ["freehold", "leasehold"], "Jordan offers these")).toEqual(["freehold", "leasehold"]);
    expect(await getTenureOptions(db, "JO")).toEqual(["freehold", "leasehold"]);
    expect(await db("audit_log").where({ action: "country_tenure_options_changed" }).orderBy("id", "desc").first()).toMatchObject({ reason: "Jordan offers these" });
    await expect(db("countries").where({ code: "JO" }).update({ tenure_options: ["castle"] })).rejects.toThrow();
  });

  it("boundaries: counts per level, super_admin only", async () => {
    const levels = await boundaryOverview(db, superAdmin, "JO");
    expect(levels.find((l) => l.level === "governorate")?.total).toBe(12);
    await expect(boundaryOverview(db, { id: 1, role: "supervisor" }, "JO")).rejects.toMatchObject({ code: "forbidden" });
  });
});
