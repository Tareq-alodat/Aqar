import { describe, expect, it } from "vitest";
import { findPropertiesOfferReads, PROPERTIES_OFFER_COLUMNS, withoutComments } from "./offerColumns";

/** The OR-0c guard (SPEC §40.1a): reads and writes of the offer columns of `properties` and of its old search index. */
const cols = (src: string) => findPropertiesOfferReads(src).map((r) => r.column);

describe("findPropertiesOfferReads", () => {
  it("covers the offer columns and the old search index, not the row times or the asset", () => {
    for (const c of ["price", "status", "owner_id", "organization_id", "title_ar", "currency", "search_tsv", "search_norm"]) expect(PROPERTIES_OFFER_COLUMNS).toContain(c);
    for (const c of ["created_at", "updated_at", "point", "display_point", "admin_area_id", "property_type", "country_code"]) expect(PROPERTIES_OFFER_COLUMNS).not.toContain(c);
  });

  it("finds alias-qualified reads in SQL and Knex column strings", () => {
    expect(cols('db.raw("SELECT p.price, p.point FROM listings l JOIN properties p ON p.id = l.property_id")')).toEqual(["price"]);
    expect(cols('db("listings as l").join("properties as pr", "pr.id", "l.property_id").select("pr.status", "l.price")')).toEqual(["status"]);
    expect(cols("sql`SELECT 1 FROM properties WHERE properties.search_tsv @@ q AND properties.search_norm % ?`")).toEqual(["search_tsv", "search_norm"]);
    expect(cols('const s = "UPDATE x SET y = 1 FROM properties AS pp WHERE pp.owner_id = ?";')).toEqual(["owner_id"]);
  });

  it("knows the read builder's alias p (listings as l + properties as p)", () => {
    expect(cols('applySearch(listingsWithProperty(db)).whereRaw("l.search_tsv @@ q OR p.search_norm % q").select("p.point", "p.price")')).toEqual(["search_norm", "price"]);
    expect(cols('db("x as p").select("p.price")')).toEqual([]);
  });

  it("finds unqualified columns in a Knex chain on properties, reading or writing (OR-0c PR 4)", () => {
    expect(cols('const r = await trx("properties").where({ id }).first("status", "point");')).toEqual(["status"]);
    expect(cols('const r = await db("properties").where({ status: "published", owner_id }).count();')).toEqual(["status", "owner_id"]);
    expect(cols('await trx("properties").where({ id }).update({ status: "pending", price });')).toEqual(["status", "price"]);
    expect(cols('await trx("properties").where({ id }).increment("view_count", 1);')).toEqual(["view_count"]);
  });

  it("leaves computed writes, the asset, other tables, JavaScript access and comments alone", () => {
    expect(cols('await db("properties").where({ id: ref.property_id }).update(property);')).toEqual([]);
    expect(cols('await trx("properties").where({ id }).update({ point, display_point, location_group_id: null });')).toEqual([]);
    expect(cols('const r = await db("listings").where({ status }).first("price");')).toEqual([]);
    expect(cols('const p = await db("listings").first("status"); if (p.status === "published") {}')).toEqual([]);
    expect(cols('db.raw("SELECT p.display_point, p.admin_area_id FROM properties p")')).toEqual([]);
    expect(cols('// properties.price used to be read here\n/* SELECT p.status FROM properties p */\nexport {};')).toEqual([]);
  });

  it("keeps line numbers and strings when it blanks comments", () => {
    const src = 'a(); // c\nconst u = "http://x"; /* b\n c */ z("properties as p", "p.price");';
    expect(withoutComments(src).split("\n")).toHaveLength(3);
    expect(withoutComments(src)).toContain('"http://x"');
    expect(findPropertiesOfferReads(src)).toEqual([{ column: "price", line: 3 }]);
  });
});
