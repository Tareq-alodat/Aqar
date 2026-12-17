import type { Knex } from "knex";
import type { ListingStatus } from "../../../../app/kernel/shared";
import type { PropertyType } from "../../../../app/modules/listings/shared";
import { typeConfig } from "../../../../app/modules/listings/shared";
import { recordAudit } from "../../../kernel";
import { buildingKey, getIdentifierScheme, type IdentifierScheme } from "./identifierService";
import type { Actor } from "../../../kernel";
import { whereListingInScope } from "./listingScope";
import { staffBlock } from "../../moderation";
import { refreshListingRisk } from "./riskChecks";

/**
 * Property identifiers in review (SPEC §2.4, §9, milestone 7d): duplicate and same-building warnings,
 * the DLS verification record staff copy by hand from maps.dls.gov.jo (no scraping, no API), and the
 * two checks against it (area, pin). Everything here is staff only and never public (CLAUDE.md rule 2):
 * the parcel key, the DLS point and the per-parcel administrative price.
 */


export class DlsError extends Error {
  constructor(readonly code: "not_found" | "own_listing" | "not_assignee" | "not_editable" | "needs_dls_numbers") {
    super(code);
  }
}

export interface DlsCheckInput {
  adminPricePerSqm: number;
  dlsAreaSqm: number;
  point: { lng: number; lat: number };
  note: string | null;
}

/**
 * Records a DLS check for one identifier and marks it verified (the assignee or the super_admin, never on
 * their own listing). Audited with the figures; the parcel point is recorded only as "[changed]".
 */
export async function recordDlsCheck(
  db: Knex,
  actor: Actor,
  listingId: number,
  identifierId: number,
  input: DlsCheckInput,
  ctx: { ipHash?: string | null } = {},
): Promise<void> {
  await db.transaction(async (trx) => {
    const row = (await whereListingInScope(trx("listings as l").join("properties as p", "p.id", "l.property_id").where("l.id", listingId), actor)
      .first("l.id", "l.property_id", "l.owner_id", "l.status", "l.assigned_supervisor_id", "p.country_code")
      .forUpdate()) as { id: number; property_id: number; owner_id: number; status: ListingStatus; assigned_supervisor_id: number | null; country_code: string } | undefined;
    if (!row) throw new DlsError("not_found");
    const block = staffBlock(actor, row);
    if (block) throw new DlsError(block);
    const ident = await trx("property_identifiers").where({ id: identifierId, property_id: row.property_id }).first("id", "value_normalized", "needs_dls_numbers");
    if (!ident) throw new DlsError("not_found");
    if (ident.needs_dls_numbers) throw new DlsError("needs_dls_numbers");
    const country = await trx("countries").where({ code: row.country_code.trim() }).first("currency");
    await trx("property_identifier_dls_checks").insert({
      identifier_id: identifierId,
      property_id: row.property_id,
      value_normalized: ident.value_normalized,
      admin_price_per_sqm: input.adminPricePerSqm,
      currency: String(country.currency).trim(),
      dls_area_sqm: input.dlsAreaSqm,
      dls_point: trx.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [input.point.lng, input.point.lat]),
      note: input.note,
      checked_by: actor.id,
    });
    await trx("property_identifiers").where({ id: identifierId }).update({ verified_by: actor.id, verified_at: trx.fn.now() });
    // The DLS checks and the price against the administrative value are risk flags (SPEC §31.2).
    await refreshListingRisk(trx, listingId);
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "identifier_verified",
      entityType: "listing",
      entityId: listingId,
      after: { identifier_id: identifierId, admin_price_per_sqm: input.adminPricePerSqm, dls_area_sqm: input.dlsAreaSqm, dls_point: "[changed]" },
      ipHash: ctx.ipHash ?? null,
    });
  });
}

/** The listing area the DLS area is compared with: land uses its own area; types on their own plot, the land area. */
export function comparableArea(type: PropertyType, areaSqm: number | null, landAreaSqm: number | null): number | null {
  if (type === "land") return areaSqm;
  if (typeConfig(type).ownPlot) return landAreaSqm;
  return null;
}

/**
 * SQL condition (alias `p` = properties) that a listing has a DLS warning: for an identifier's latest check
 * that still matches its value, the listing area differs from the DLS area by more than the country's
 * tolerance, or the true pin is farther than the country's distance from the DLS point. Used by the queue
 * flag and bulk approve; `identifierReview` computes the same per identifier.
 */
export const DLS_WARNING_SQL = `EXISTS (
  SELECT 1 FROM property_identifiers i
  JOIN LATERAL (
    SELECT c.dls_area_sqm, c.dls_point FROM property_identifier_dls_checks c
     WHERE c.identifier_id = i.id AND c.value_normalized = i.value_normalized
     ORDER BY c.checked_at DESC, c.id DESC LIMIT 1
  ) c ON true
  JOIN countries co ON co.code = p.country_code
  WHERE i.property_id = p.id AND NOT i.needs_dls_numbers AND (
    (p.point IS NOT NULL AND ST_Distance(p.point, c.dls_point) > co.dls_pin_distance_m)
    OR (
      (CASE WHEN p.property_type = 'land' THEN p.area_sqm ELSE p.land_area_sqm END) IS NOT NULL
      AND abs((CASE WHEN p.property_type = 'land' THEN p.area_sqm ELSE p.land_area_sqm END) - c.dls_area_sqm) * 100 > co.dls_area_tolerance_pct * c.dls_area_sqm
    )
  ))`;

/** SQL condition (alias `p`) that another listing (not a draft) has the same identifier value. */
export const DUPLICATE_IDENTIFIER_SQL = `EXISTS (
  SELECT 1 FROM property_identifiers i
  JOIN property_identifiers j ON j.country_code = i.country_code AND j.scheme = i.scheme AND j.value_normalized = i.value_normalized
   AND j.property_id <> i.property_id AND NOT j.needs_dls_numbers
  JOIN listings q ON q.property_id = j.property_id AND q.status <> 'draft'
  WHERE i.property_id = p.id AND NOT i.needs_dls_numbers)`;

/** SQL condition (alias `p`) that an identifier still needs its DLS numbers (saved before the DLS format). */
export const NEEDS_DLS_NUMBERS_SQL = "EXISTS (SELECT 1 FROM property_identifiers i WHERE i.property_id = p.id AND i.needs_dls_numbers)";

export interface IdentifierMatchView {
  id: number;
  status: ListingStatus;
}

export interface IdentifierReview {
  id: number;
  scheme: string;
  value: string;
  /** Key schemes: the parts as saved, for display with the scheme's labels. */
  parts: Record<string, string> | null;
  /** The DLS parcel key (staff only). */
  key: string;
  needsDlsNumbers: boolean;
  verified: boolean;
  /** Other listings with the same value: in the actor's scope with their id, the rest only counted (SPEC §2.4). */
  duplicates: IdentifierMatchView[];
  duplicatesElsewhere: number;
  /** Same parcel key, another apartment: a hint, not a duplicate. */
  sameBuilding: IdentifierMatchView[];
  sameBuildingElsewhere: number;
  /** The latest DLS check of the current value. */
  dls: {
    adminPricePerSqm: number;
    currency: string;
    dlsAreaSqm: number;
    point: { lng: number; lat: number };
    note: string | null;
    checkedBy: string | null;
    checkedAt: string;
    /** Listing area vs DLS area, when the type has a comparable area (land, or the land area of types on their own plot). */
    area: { listing: number; dls: number; diffPct: number; warning: boolean } | null;
    /** Distance from the true pin to the DLS parcel point. */
    pin: { distanceM: number; warning: boolean } | null;
  } | null;
}

/** One identifier's facts, before the actor's scope is applied: every other listing (not a draft) with the same value or the same building. */
export interface IdentifierFacts extends Omit<IdentifierReview, "duplicates" | "duplicatesElsewhere" | "sameBuilding" | "sameBuildingElsewhere" | "dls"> {
  duplicateIds: number[];
  sameBuildingIds: number[];
  others: IdentifierMatchView[];
  dls: (NonNullable<IdentifierReview["dls"]> & { checkId: number }) | null;
  /** The country's DLS tolerances (SPEC §2.4). */
  areaTolerancePct: number;
  pinDistanceM: number;
}

/**
 * Identifiers of one listing with their matches and their latest DLS check, for every caller: the review screen
 * (`identifierReview`, which splits the matches by the actor's scope) and the risk re-check (SPEC §31.2). No scope
 * here: the caller has checked access, and the matches are never shown from this. The identifiers are the
 * listing's property's; the matches are the other properties' listings, by listing id (SPEC §40.1a).
 */
export async function identifierFacts(db: Knex | Knex.Transaction, listingId: number): Promise<IdentifierFacts[]> {
  const listing = await db("listings as l")
    .join("properties as p", "p.id", "l.property_id")
    .join("countries as c", "c.code", "p.country_code")
    .where("l.id", listingId)
    .first("l.property_id", "p.property_type", "p.area_sqm", "p.land_area_sqm", "p.country_code", "c.dls_area_tolerance_pct", "c.dls_pin_distance_m");
  if (!listing) return [];
  const propertyId = listing.property_id as number;
  const rows = (await db("property_identifiers").where({ property_id: propertyId }).orderBy("scheme").select("id", "scheme", "value", "value_normalized", "parts", "needs_dls_numbers", "verified_at")) as Array<{
    id: number;
    scheme: string;
    value: string;
    value_normalized: string;
    parts: Record<string, string> | null;
    needs_dls_numbers: boolean;
    verified_at: Date | null;
  }>;
  const out: IdentifierFacts[] = [];
  for (const r of rows) {
    const scheme: IdentifierScheme | null = await getIdentifierScheme(db, r.scheme);
    const duplicateIds: number[] = [];
    const sameBuildingIds: number[] = [];
    let others: Array<{ id: number; status: ListingStatus; value_normalized: string }> = [];
    if (scheme && !r.needs_dls_numbers) {
      others = (await db("property_identifiers as j")
        // The other properties' listings (§40.1a): matches are listings, by listing id.
        .join("listings as q", "q.property_id", "j.property_id")
        .where({ "j.country_code": listing.country_code, "j.scheme": r.scheme, "j.needs_dls_numbers": false })
        .whereNot("j.property_id", propertyId)
        .whereNot("q.status", "draft")
        .where((w) => {
          w.where("j.value_normalized", r.value_normalized);
          const bkey = buildingKey(scheme, r.value_normalized);
          if (bkey) w.orWhere("j.value_normalized", bkey).orWhereLike("j.value_normalized", `${bkey.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`);
        })
        .orderBy("q.id")
        .select("q.id", "q.status", "j.value_normalized")) as Array<{ id: number; status: ListingStatus; value_normalized: string }>;
      for (const o of others) (o.value_normalized === r.value_normalized ? duplicateIds : sameBuildingIds).push(o.id);
    }
    const check = r.needs_dls_numbers
      ? null
      : await db("property_identifier_dls_checks as c")
          .leftJoin("users as u", "u.id", "c.checked_by")
          .where({ "c.identifier_id": r.id, "c.value_normalized": r.value_normalized })
          .orderBy([
            { column: "c.checked_at", order: "desc" },
            { column: "c.id", order: "desc" },
          ])
          .first(
            "c.id",
            "c.admin_price_per_sqm",
            "c.currency",
            "c.dls_area_sqm",
            "c.note",
            "c.checked_at",
            "u.name as checked_by",
            db.raw("ST_X(c.dls_point::geometry) AS lng"),
            db.raw("ST_Y(c.dls_point::geometry) AS lat"),
            db.raw("(SELECT ST_Distance(p.point, c.dls_point) FROM properties p WHERE p.id = c.property_id AND p.point IS NOT NULL) AS distance_m"),
          );
    let dls: IdentifierFacts["dls"] = null;
    if (check) {
      const dlsArea = Number(check.dls_area_sqm);
      const listingArea = comparableArea(listing.property_type, num(listing.area_sqm), num(listing.land_area_sqm));
      const diffPct = listingArea === null ? null : (Math.abs(listingArea - dlsArea) / dlsArea) * 100;
      const distance = check.distance_m === null ? null : Number(check.distance_m);
      dls = {
        checkId: Number(check.id),
        adminPricePerSqm: Number(check.admin_price_per_sqm),
        currency: String(check.currency).trim(),
        dlsAreaSqm: dlsArea,
        point: { lng: Number(Number(check.lng).toFixed(6)), lat: Number(Number(check.lat).toFixed(6)) },
        note: check.note,
        checkedBy: check.checked_by,
        checkedAt: new Date(check.checked_at).toISOString(),
        area: listingArea === null || diffPct === null ? null : { listing: listingArea, dls: dlsArea, diffPct: Math.round(diffPct * 10) / 10, warning: diffPct > Number(listing.dls_area_tolerance_pct) },
        pin: distance === null ? null : { distanceM: Math.round(distance), warning: distance > Number(listing.dls_pin_distance_m) },
      };
    }
    out.push({
      id: r.id,
      scheme: r.scheme,
      value: r.value,
      parts: r.parts,
      key: r.value_normalized,
      needsDlsNumbers: r.needs_dls_numbers,
      verified: r.verified_at !== null,
      duplicateIds,
      sameBuildingIds,
      others: others.map((o) => ({ id: o.id, status: o.status })),
      dls,
      areaTolerancePct: Number(listing.dls_area_tolerance_pct),
      pinDistanceM: Number(listing.dls_pin_distance_m),
    });
  }
  return out;
}

/** Identifiers of one listing for its review screen (scope already checked by the caller): matches split by the actor's scope. */
export async function identifierReview(db: Knex, actor: Actor, listingId: number): Promise<IdentifierReview[]> {
  const facts = await identifierFacts(db, listingId);
  const all = [...new Set(facts.flatMap((f) => f.others.map((o) => o.id)))];
  const inScope = new Set<number>(all.length ? await whereListingInScope(db("listings as l").join("properties as p", "p.id", "l.property_id").whereIn("l.id", all), actor).pluck("l.id") : []);
  return facts.map((f) => {
    const status = new Map(f.others.map((o) => [o.id, o.status]));
    const split = (ids: number[]) => ({ seen: ids.filter((id) => inScope.has(id)).map((id) => ({ id, status: status.get(id)! })), elsewhere: ids.filter((id) => !inScope.has(id)).length });
    const dup = split(f.duplicateIds);
    const bld = split(f.sameBuildingIds);
    const { checkId: _checkId, ...dls } = f.dls ?? { checkId: 0 };
    return {
      id: f.id,
      scheme: f.scheme,
      value: f.value,
      parts: f.parts,
      key: f.key,
      needsDlsNumbers: f.needsDlsNumbers,
      verified: f.verified,
      duplicates: dup.seen,
      duplicatesElsewhere: dup.elsewhere,
      sameBuilding: bld.seen,
      sameBuildingElsewhere: bld.elsewhere,
      dls: f.dls ? (dls as NonNullable<IdentifierReview["dls"]>) : null,
    };
  });
}

const num = (v: string | number | null) => (v === null ? null : Number(v));
