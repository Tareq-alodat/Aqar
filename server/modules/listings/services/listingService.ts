import { maskContacts } from "../../../../app/modules/listings/shared";
import type { Knex } from "knex";
import { AMENITY_TAGS, PUBLIC_DETAIL_STATUSES, type AmenityTag, type Furnished, LEASE_TENURES, type TenureKind, type ServiceChargePeriod, type ListingStatus, type ListingType, type LocationPrecision, type RentPeriod, type Role } from "../../../../app/kernel/shared";
import { type PropertyType } from "../../../../app/modules/listings/shared";
import type { ApartmentStyle, LandZoning } from "../../../../app/modules/listings/shared";
import type { BBox } from "../../../../app/kernel/shared";
import type { Locale } from "../../../../app/kernel/shared";
import { publicAddress } from "../../../../app/modules/listings/shared";
import { getCountryAddressFields } from "../../geo";
import { resolveContactNumber, type ContactNumber } from "./contactService";
import { getStaffAccess, isAreaInScope } from "../../../kernel";
import { activeOrganizationId, organizationCards } from "../../organizations";
import { listingsWithProperty } from "./listingRead";
import { applyFilters, filtersFromQuery, selectCards, toCard, type CardRow, type ListingCard } from "../../search";

/**
 * Listing detail (SPEC §10). One public serializer for the page loader and
 * GET /api/v1/listings/:id, with an explicit field list (CLAUDE.md rules 1–2):
 * never the owner's phone, the true `point`, property identifiers, the
 * owner's email, or address fields that are not `public` (§4.3).
 */

export interface Viewer {
  userId: number;
  role: Role;
}

export interface AreaCrumb {
  id: number;
  level: string;
  name: string;
  bbox: BBox;
}

export interface ListingDetail {
  id: number;
  /** The listing's market (public: it is in the URL of the map); the footer shows that country's legal details. */
  countryCode: string;
  slug: string | null;
  status: ListingStatus;
  title: string;
  description: string | null;
  propertyType: PropertyType;
  listingType: ListingType;
  rentPeriod: RentPeriod | null;
  price: number | null;
  currency: string;
  currencyDecimals: number;
  pricePerSqm: number | null;
  areaSqm: number | null;
  /** The plot's area for types built on their own plot (SPEC §4.1). */
  landAreaSqm: number | null;
  landZoning: LandZoning | null;
  apartmentStyle: ApartmentStyle | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floors: number | null;
  floorNumber: number | null;
  ageYears: number | null;
  furnished: Furnished | null;
  features: { parking: boolean; garden: boolean; pool: boolean; elevator: boolean };
  amenities: AmenityTag[];
  /** Tenure (SPEC §4.1, 7g), only while the country still offers the value; years only for leasehold / usufruct. */
  tenure: { kind: TenureKind; yearsRemaining: number | null } | null;
  /** Service charge (SPEC §4.1): a cost description in the listing's currency, never part of the price. */
  serviceCharge: { amount: number; period: ServiceChargePeriod; currency: string; decimals: number } | null;
  viewCount: number;
  publishedAt: string | null;
  /** The public point only (display_point), always shown as an approximate area (circle). */
  location: { lng: number; lat: number } | null;
  areaPath: AreaCrumb[];
  /** Typed address fields allowed for this listing (§4.3), labelled in `locale`. */
  address: Array<{ key: string; label: string; value: string }>;
  /** Photos only, cover first. */
  images: Array<{ url: string; thumbnailUrl: string; width: number; height: number }>;
  /** Floor plans (SPEC §4.4), re-encoded like photos: no file name or metadata. Empty when the listing has none. */
  floorPlans: Array<{ url: string; thumbnailUrl: string; width: number; height: number }>;
  owner: {
    /** Agents: full name. Individuals (owners, admins): first name only — see publicOwnerName. */
    name: string;
    role: Role;
    memberSince: string;
    company: { name: string; logoUrl: string | null; verified: boolean } | null;
  };
  /** Proxy number; only while the listing is open to enquiries (`published`, `reserved`). */
  contact: ContactNumber | null;
  /**
   * Other published units listed in the same building (SPEC §4.3, §10): at most 6 rows, this listing excluded,
   * with the total for the "show all on the map" link. Null when the listing is not in a building with others.
   */
  building: { groupId: string; total: number; units: BuildingUnit[] } | null;
}

/**
 * Name shown publicly for the person behind a listing (milestone 5 review):
 * agents act professionally and keep their full name (with their company);
 * individuals — every other role — show only their first name, never the
 * full name.
 */
export function publicOwnerName(fullName: string, role: Role): string {
  const name = fullName.trim();
  if (role === "agent") return name;
  return name.split(/\s+/u)[0] ?? "";
}

/**
 * How the listing was listed (SPEC §3.1, milestone 7h): a listing with an organization is an agent listing (the
 * organization is the lister); every other listing is a private owner's, including the earlier listings of an owner
 * who later became an agent (first name, no organization).
 */
function listedAs(row: { organization_id: number | null }): Role {
  return row.organization_id !== null ? "agent" : "owner";
}

export type DetailAccess = "public" | "preview";

interface DetailRow {
  id: number;
  owner_id: number;
  country_code: string;
  country_active: boolean;
  admin_area_id: number | null;
  assigned_supervisor_id: number | null;
  slug: string | null;
  status: ListingStatus;
  title_ar: string | null;
  title_en: string | null;
  description_ar: string | null;
  description_en: string | null;
  property_type: PropertyType;
  listing_type: ListingType;
  rent_period: RentPeriod | null;
  price: string | null;
  currency: string;
  currency_decimals: number;
  area_sqm: string | null;
  land_area_sqm: string | null;
  land_zoning: LandZoning | null;
  apartment_style: ApartmentStyle | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floors: number | null;
  floor_number: number | null;
  age_years: number | null;
  furnished: Furnished | null;
  parking: boolean;
  garden: boolean;
  pool: boolean;
  elevator: boolean;
  amenities: string[];
  tenure: TenureKind | null;
  lease_years_remaining: number | null;
  service_charge: string | null;
  service_charge_period: ServiceChargePeriod | null;
  tenure_options: string[];
  view_count: number;
  published_at: Date | null;
  location_precision: LocationPrecision;
  location_group_id: string | null;
  address: Record<string, unknown>;
  lng: number | null;
  lat: number | null;
  owner_name: string;
  organization_id: number | null;
  property_id: number;
  owner_since: Date;
}

const num = (v: string | number | null) => (v === null ? null : Number(v));
const publicImage = (i: { url: string; thumbnail_url: string; width: number; height: number }) => ({ url: i.url, thumbnailUrl: i.thumbnail_url, width: i.width, height: i.height });
/**
 * Unpublished listings: the holder (a private owner, or any active member of the listing's organization, SPEC §3.1),
 * the super_admin, or a supervisor (active profile) with the listing in scope.
 */
async function canPreview(db: Knex, viewer: Viewer, row: { owner_id: number; organization_id: number | null; admin_area_id: number | null }): Promise<boolean> {
  if (row.organization_id === null ? viewer.userId === row.owner_id : (await activeOrganizationId(db, viewer.userId)) === row.organization_id) return true;
  const actor = { id: viewer.userId, role: viewer.role };
  if ((await getStaffAccess(db, actor)) !== "ok") return false;
  return viewer.role === "super_admin" || (await isAreaInScope(db, viewer.userId, row.admin_area_id));
}

export const isPublicStatus = (s: ListingStatus) => (PUBLIC_DETAIL_STATUSES as readonly string[]).includes(s);
const hasContact = (s: ListingStatus) => s === "published" || s === "reserved";

async function areaPath(db: Knex, areaId: number | null, locale: Locale): Promise<AreaCrumb[]> {
  if (areaId === null) return [];
  const r = await db.raw<{ rows: Array<{ id: number; level: string; name_ar: string; name_en: string; b: number[] }> }>(
    `WITH RECURSIVE path AS (
       SELECT id, parent_id, level, name_ar, name_en, boundary, 0 AS depth FROM admin_areas WHERE id = ?
       UNION ALL
       SELECT a.id, a.parent_id, a.level, a.name_ar, a.name_en, a.boundary, p.depth + 1
         FROM admin_areas a JOIN path p ON a.id = p.parent_id
     )
     SELECT id, level, name_ar, name_en,
            ARRAY[ST_XMin(boundary::geometry), ST_YMin(boundary::geometry), ST_XMax(boundary::geometry), ST_YMax(boundary::geometry)] AS b
       FROM path ORDER BY depth DESC`,
    [areaId],
  );
  return r.rows.map((a) => ({
    id: a.id,
    level: a.level,
    name: locale === "ar" ? a.name_ar : a.name_en,
    bbox: a.b.map((v) => Number(Number(v).toFixed(5))) as BBox,
  }));
}

/**
 * The listing as `viewer` may see it, or null (→ 404).
 * Public: published, reserved, sold, rented. The owner, the super_admin and
 * the supervisor whose scope contains the listing also get a "preview" of
 * unpublished listings. Contact only while published
 * or reserved (sold/rented listings show no number).
 */
export async function getListingDetail(
  db: Knex,
  id: number,
  viewer: Viewer | null,
  locale: Locale,
): Promise<{ listing: ListingDetail; access: DetailAccess } | null> {
  const row = (await db("listings as l")
    .join("properties as p", "p.id", "l.property_id")
    .join("countries as c", "c.code", "p.country_code")
    .join("users as u", "u.id", "l.owner_id")
    .where("l.id", id)
    .first(
      "l.id",
      "l.owner_id",
      "p.country_code",
      "c.is_active as country_active",
      "p.admin_area_id",
      "l.assigned_supervisor_id",
      "l.slug",
      "l.status",
      "l.title_ar",
      "l.title_en",
      "l.description_ar",
      "l.description_en",
      "p.property_type",
      "l.listing_type",
      "l.rent_period",
      "l.price",
      "l.currency",
      "c.currency_decimals",
      "p.area_sqm",
      "p.land_area_sqm",
      "p.land_zoning",
      "p.apartment_style",
      "p.bedrooms",
      "p.bathrooms",
      "p.floors",
      "p.floor_number",
      "p.age_years",
      "p.furnished",
      "p.parking",
      "p.garden",
      "p.pool",
      "p.elevator",
      "p.amenities",
      "p.tenure",
      "p.lease_years_remaining",
      "p.service_charge",
      "p.service_charge_period",
      "c.tenure_options",
      "l.view_count",
      "l.published_at",
      "p.location_precision",
      "p.location_group_id",
      "p.address",
      db.raw("ST_X(p.display_point::geometry) AS lng"),
      db.raw("ST_Y(p.display_point::geometry) AS lat"),
      "u.name as owner_name",
      "l.organization_id",
      "l.property_id",
      "u.created_at as owner_since",
    )) as DetailRow | undefined;
  if (!row) return null;

  let access: DetailAccess;
  // A deactivated country's listings leave every public output (SPEC §2.1); the owner and staff still preview them.
  if (isPublicStatus(row.status) && row.country_active) access = "public";
  else if (viewer && (await canPreview(db, viewer, row))) access = "preview";
  else return null;

  const pick = (ar: string | null, en: string | null) => (locale === "ar" ? (ar ?? en) : (en ?? ar));
  const [fields, path, images, contact] = await Promise.all([
    getCountryAddressFields(db, row.country_code),
    areaPath(db, row.admin_area_id, locale),
    db("property_images").where({ listing_id: row.id }).orderBy(["kind", "order_index"]).select("kind", "url", "thumbnail_url", "width", "height"),
    hasContact(row.status)
      ? resolveContactNumber(db, {
          id: row.id,
          propertyId: row.property_id,
          adminAreaId: row.admin_area_id,
          countryCode: row.country_code,
          assignedSupervisorId: row.assigned_supervisor_id,
        })
      : Promise.resolve(null),
  ]);
  const visible = publicAddress(fields, row.address ?? {});
  // The lister organization's public card (name, logo, verified badge; SPEC §3.1, §10).
  const organization = row.organization_id !== null ? ((await organizationCards(db, [row.organization_id])).get(row.organization_id) ?? null) : null;
  const others =
    row.location_group_id && row.status === "published"
      ? await buildingUnits(db, row.location_group_id, {}, locale, { excludeId: row.id, limit: BUILDING_SECTION_MAX })
      : null;
  const price = num(row.price);
  const areaSqm = num(row.area_sqm);

  return {
    access,
    listing: {
      id: row.id,
      countryCode: row.country_code.trim(),
      slug: row.slug,
      status: row.status,
      // Contact details written into listing text are masked in public output, previews included (§8.1).
      title: maskContacts(pick(row.title_ar, row.title_en) ?? ""),
      description: maskContacts(pick(row.description_ar, row.description_en)),
      propertyType: row.property_type,
      listingType: row.listing_type,
      rentPeriod: row.rent_period,
      price,
      currency: row.currency.trim(),
      currencyDecimals: row.currency_decimals,
      pricePerSqm: price !== null && areaSqm ? price / areaSqm : null,
      areaSqm,
      landAreaSqm: num(row.land_area_sqm),
      landZoning: row.land_zoning,
      apartmentStyle: row.apartment_style,
      bedrooms: row.bedrooms,
      bathrooms: row.bathrooms,
      floors: row.floors,
      floorNumber: row.floor_number,
      ageYears: row.age_years,
      furnished: row.furnished,
      features: { parking: row.parking, garden: row.garden, pool: row.pool, elevator: row.elevator },
      amenities: (row.amenities ?? []).filter((a): a is AmenityTag => (AMENITY_TAGS as readonly string[]).includes(a)),
      tenure:
        row.tenure && (row.tenure_options ?? []).includes(row.tenure)
          ? { kind: row.tenure, yearsRemaining: (LEASE_TENURES as readonly string[]).includes(row.tenure) ? row.lease_years_remaining : null }
          : null,
      serviceCharge:
        row.service_charge !== null && row.service_charge_period
          ? { amount: Number(row.service_charge), period: row.service_charge_period, currency: row.currency.trim(), decimals: row.currency_decimals }
          : null,
      viewCount: row.view_count,
      publishedAt: row.published_at ? row.published_at.toISOString() : null,
      location:
        row.lng !== null && row.lat !== null
          ? { lng: Number(Number(row.lng).toFixed(6)), lat: Number(Number(row.lat).toFixed(6)) }
          : null,
      areaPath: path,
      address: fields
        .filter((f) => visible[f.field_key] !== undefined)
        .map((f) => ({ key: f.field_key, label: locale === "ar" ? f.label_ar : f.label_en, value: visible[f.field_key]! })),
      images: images.filter((i) => i.kind === "photo").map(publicImage),
      floorPlans: images.filter((i) => i.kind === "floor_plan").map(publicImage),
      owner: {
        name: publicOwnerName(row.owner_name, listedAs(row)),
        role: listedAs(row),
        memberSince: row.owner_since.toISOString(),
        company: organization
          ? {
              name: pick(organization.nameAr, organization.nameEn) ?? "",
              logoUrl: organization.logoUrl,
              verified: organization.verified,
            }
          : null,
      },
      contact,
      building: others && others.total > 0 ? { groupId: others.groupId, total: others.total, units: others.units } : null,
    },
  };
}

export const SIMILAR_COUNT = 4;
export const SIMILAR_RADIUS_M = 5000;

/**
 * Similar listings (SPEC §10): same property type and listing type, published only, nearest
 * SIMILAR_COUNT within 5 km; any remaining places filled from the same city,
 * newest first.
 */
export async function similarListings(db: Knex, id: number, locale: Locale): Promise<ListingCard[]> {
  const self = await listingsWithProperty(db).where("l.id", id).first("l.id", "l.property_id", "p.property_type", "l.listing_type", "p.country_code", "p.admin_area_id");
  if (!self) return [];
  const base = () =>
    listingsWithProperty(db)
      .where({ "l.status": "published", "p.property_type": self.property_type, "l.listing_type": self.listing_type, "p.country_code": self.country_code })
      .whereNot("l.id", id);

  const nearby: CardRow[] = await selectCards(db, base())
    // The listing's own property (its id is not the listing's, SPEC §40.1a).
    .whereRaw("ST_DWithin(p.display_point, (SELECT display_point FROM properties WHERE id = ?), ?)", [self.property_id, SIMILAR_RADIUS_M])
    .orderByRaw("ST_Distance(p.display_point, (SELECT display_point FROM properties WHERE id = ?)), l.id", [self.property_id])
    .limit(SIMILAR_COUNT);

  let fill: CardRow[] = [];
  if (nearby.length < SIMILAR_COUNT && self.admin_area_id) {
    const city = await db.raw<{ rows: Array<{ id: number }> }>(
      `WITH RECURSIVE up AS (
         SELECT id, parent_id, level FROM admin_areas WHERE id = ?
         UNION ALL SELECT a.id, a.parent_id, a.level FROM admin_areas a JOIN up ON a.id = up.parent_id
       ) SELECT id FROM up WHERE level = 'city' LIMIT 1`,
      [self.admin_area_id],
    );
    const cityId = city.rows[0]?.id;
    if (cityId) {
      fill = await selectCards(db, base())
        .whereNotIn("l.id", nearby.map((n) => n.id))
        .whereRaw(
          `p.admin_area_id IN (WITH RECURSIVE d AS (
             SELECT id FROM admin_areas WHERE id = ?
             UNION ALL SELECT a.id FROM admin_areas a JOIN d ON a.parent_id = d.id
           ) SELECT id FROM d)`,
          [cityId],
        )
        .orderBy([
          { column: "l.published_at", order: "desc" },
          { column: "l.id", order: "desc" },
        ])
        .limit(SIMILAR_COUNT - nearby.length);
    }
  }
  return [...nearby, ...fill].map((r) => toCard(r, locale));
}

/** Whether the user saved the listing (favourite). */
export async function isSaved(db: Knex, userId: number, listingId: number): Promise<boolean> {
  return Boolean(await db("saved_properties").where({ user_id: userId, listing_id: listingId }).first("id"));
}

/** Save (favourite) a publicly visible listing; false when it is not public. */
export async function saveListing(db: Knex, userId: number, listingId: number): Promise<boolean> {
  const l = await db("listings").where({ id: listingId }).first("status", "property_id");
  if (!l || !isPublicStatus(l.status)) return false;
  await db("saved_properties").insert({ user_id: userId, listing_id: listingId, property_id: l.property_id }).onConflict(["user_id", "listing_id"]).ignore();
  return true;
}

export async function unsaveListing(db: Knex, userId: number, listingId: number): Promise<void> {
  await db("saved_properties").where({ user_id: userId, listing_id: listingId }).delete();
}

// ── Buildings (SPEC §4.3, §5.4): the published units listed in one building ──────────────────────────

/** Rows in the listing page's "other units in this building" section. */
export const BUILDING_SECTION_MAX = 6;

/** Units per page of a building (the preview, the expanded card). */
export const BUILDING_PAGE_SIZE = 20;

export interface BuildingUnit {
  id: number;
  slug: string | null;
  propertyType: PropertyType;
  listingType: ListingType;
  price: number | null;
  currency: string;
  rentPeriod: RentPeriod | null;
  floorNumber: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqm: number | null;
  thumbnailUrl: string | null;
}

export interface BuildingView {
  groupId: string;
  /** The building's area (neighbourhood) name in the page language. */
  areaName: string | null;
  units: BuildingUnit[];
  /** Matching units (all pages). */
  total: number;
  page: number;
  pageSize: number;
}

export class BuildingQueryError extends Error {
  constructor(readonly fields: string[]) {
    super("invalid building query");
  }
}

/**
 * The published units of a building that match the map's filters and text (`query`, as for /map/points), sorted by floor
 * (unknown floors last), then price, paged above BUILDING_PAGE_SIZE. Null when the building has no published unit
 * (404). Public fields only: never `point`, the anchor, the address or the lister.
 */
export async function buildingUnits(
  db: Knex,
  groupId: string,
  query: Record<string, unknown>,
  locale: Locale,
  opts: { excludeId?: number; limit?: number } = {},
): Promise<BuildingView | null> {
  const { filters, text, invalid } = filtersFromQuery(query);
  if (invalid.length) throw new BuildingQueryError(invalid);
  const page = Math.max(1, Math.min(1000, Number(query.page) || 1));
  const country = await listingsWithProperty(db).where({ "p.location_group_id": groupId, "l.status": "published" }).first("p.country_code");
  if (!country) return null;

  const base = applyFilters(listingsWithProperty(db), country.country_code as string, filters, text).where("p.location_group_id", groupId);
  if (opts.excludeId !== undefined) base.whereNot("l.id", opts.excludeId);
  const total = Number((await base.clone().count({ n: "*" }).first())?.n ?? 0);
  const size = opts.limit ?? BUILDING_PAGE_SIZE;
  const rows = (await selectCards(db, base.clone())
    .select("p.floor_number")
    .orderByRaw("p.floor_number ASC NULLS LAST, l.price ASC NULLS LAST, l.id")
    .limit(size)
    .offset((page - 1) * size)) as Array<CardRow & { floor_number: number | null }>;
  // The area name from any published unit (all are in the same building), also when no unit matches.
  const named = rows[0] ?? ((await selectCards(db, listingsWithProperty(db).where({ "p.location_group_id": groupId, "l.status": "published" })).first()) as CardRow);
  return {
    groupId,
    areaName: toCard(named, locale).areaName,
    total,
    page,
    pageSize: size,
    units: rows.map((r) => {
      const c = toCard(r, locale);
      return {
        id: c.id,
        slug: c.slug,
        propertyType: c.propertyType,
        listingType: c.listingType,
        price: c.price,
        currency: c.currency,
        rentPeriod: c.rentPeriod,
        floorNumber: r.floor_number ?? null,
        bedrooms: c.bedrooms,
        bathrooms: c.bathrooms,
        areaSqm: c.areaSqm,
        thumbnailUrl: c.thumbnailUrl,
      };
    }),
  };
}
