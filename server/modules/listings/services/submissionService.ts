import { todayIn } from "../../../../app/modules/organizations/shared";
import { createHash, randomUUID } from "node:crypto";
import type { Knex } from "knex";
import { AMENITY_TAGS, DEFAULT_SUBMISSIONS_PER_DAY, DRAFT_LIMIT, EDITABLE_LISTING_STATUSES, LISTER_ROLES, MAX_PHOTOS, RETURN_FIELDS, type AmenityTag, type CommissionPayerType, type Furnished, type ListingStatus, type ListingType, type OffersVisibility, type RentPeriod, type ReturnField, type Role, LEASE_TENURES, type ServiceChargePeriod, type TenureKind } from "../../../../app/kernel/shared";
import { MAX_FLOOR_PLANS, type ImageKind, type PropertyType } from "../../../../app/modules/listings/shared";
import { assistantFieldApplies, assistantFieldSchema, detectContacts, stillFilled } from "../../../../app/modules/listings/shared";
import { maskPhone } from "../../../../app/kernel/shared";
import { buildAddressSchema, type CountryAddressField } from "../../../../app/modules/listings/shared";
import {
  type DETAIL_FIELD_OF,
  detailApplies,
  hasAtMostDecimals,
  missingForSubmit,
  type DetailsStep,
  type DraftView,
  type LocationStep,
  type MissingField,
  type SaveStep,
  type SubmitInput,
  type SubmitRequirements,
  type TypeStep,
} from "../../../../app/modules/listings/shared";
import { hasServiceCharge, hasTenure, typeConfig, type ApartmentStyle, type LandZoning } from "../../../../app/modules/listings/shared";
import {
  canMarkReduced,
  defaultListerType,
  hasBuilding,
  hasLandArea,
  hasPaymentPlan,
  type AreaBasis,
  type ConstructionStatus,
  type IntakeStepInput,
  type IntakeView,
  type ListerType,
  type OwnershipStatus,
  type PriceState,
} from "../../../../app/modules/listings/shared";
import { listingIntakeEnabled } from "../intakeFlag";
import { listingAssistantConfig, type AssistantConfig } from "../assistant/config";
import type { ExtractionProvider } from "../assistant/provider";
import { COMMISSION_TERMS_VERSION } from "../../../../app/modules/deals/shared";
import type { Secrets } from "../../../kernel";
import { allQueries, getCountrySubmissionInfo, getTenureOptions, isCountryActive, listActiveCountries } from "../../../kernel";
import { staffDirectory } from "../../../kernel";
import { listingCommissionRate } from "../../deals";
import { DomainEventRejected, emit, recordAudit, recordStatusChange } from "../../../kernel";
import { decrypt, protectPhone } from "../../../kernel";
import { getIdentifierScheme, IdentifierError, normalizeIdentifier, type IdentifierInput, type IdentifierScheme } from "./identifierService";
import { processImage } from "../../../kernel";
import { activeOrganizationId, listingSubmitBlock, organizationCountries } from "../../organizations";
import { OFFER_COLUMNS, insertListing, updateListing } from "./listingColumns";
import { assertNoConflictingOffer, listerKeyOf } from "./offerRules";
import { refreshListingRisk } from "./riskChecks";
import { runMatchCheck } from "./matchService";
import { linkDraftAtCreate } from "./propertyLink";
import { offsetPointSql, syncLocationGroup } from "./buildingService";
import { findAdminAreaForPoint, findCountryAt, getAreaPath, getCountryAddressFields } from "../../geo";
import type { Storage } from "../../../kernel";

/** A unit inside a building (SPEC §4.1, §4.3): apartments, hotel apartments, shops, offices, clinics, showrooms. */
export const isUnitType = (type: string): boolean => Boolean(typeConfig(type as PropertyType)?.unit);

/**
 * Submit wizard (SPEC §7): drafts owned by one lister, saved step by step,
 * then submitted → `pending`. Everything here is owner-only; responses carry
 * the true pin (CLAUDE.md rule 2 editing exception) and must be `no-store`.
 * The owner's phone is never returned — only a masked form (rule 1).
 */

export type SubmissionErrorCode =
  | "forbidden"
  | "not_found"
  | "not_editable"
  | "submission_rate_limited"
  | "draft_limit"
  | "out_of_area"
  | "too_many_photos"
  | "too_many_floor_plans"
  | "incomplete"
  | "terms_outdated"
  | "phone_required"
  | "phone_invalid"
  | "invalid_order"
  | "requested_unchanged"
  | "supervisor_unavailable"
  | "supervisor_change_used"
  // Milestone 7c (SPEC §3): registered as an agent and not approved yet; the office licence is past its grace period.
  | "agent_approval_pending"
  | "license_expired"
  // The listing's market is not active (countries.is_active): no new drafts or submissions there.
  | "country_inactive"
  // An individual's new listing needs its country (SPEC §7, owner decision 2026-12-18): none was given.
  | "country_required"
  // An office member's listing takes the office's country, and the office has none (no office area): staff must set it.
  | "organization_country_missing"
  // A save step that does not exist for this deployment (the listing-intake step while its flag is off).
  | "invalid_input";

export class SubmissionError extends Error {
  constructor(
    readonly code: SubmissionErrorCode,
    readonly missing?: MissingField[],
    /** For `submission_rate_limited`: seconds until the next submission is allowed. */
    readonly retryAfterS?: number,
  ) {
    super(code);
  }
}

/** Field-level problems from a save; the rest of the step is still saved (autosave). */
export type FieldErrors = Record<string, string>;

export interface Lister {
  id: number;
  role: Role;
}

export interface SubmissionDeps {
  db: Knex;
  storage: Storage;
  phoneSecrets: () => Secrets;
  /** Listing submissions per user per rolling 24 h (env `SUBMISSIONS_PER_DAY`, default 10). */
  submissionsPerDay?: number;
  /** Listing intake steps (SPEC §7); default: the `listing_intake` flag (on in development). */
  intakeEnabled?: boolean;
  /** The listing assistant (SPEC §37.3): config (null = off) and provider overrides; default from env. */
  assistant?: { config?: AssistantConfig | null; provider?: ExtractionProvider };
  now?: () => Date;
}

const isLister = (role: Role) => (LISTER_ROLES as readonly string[]).includes(role);
const num = (v: string | number | null): number | null => (v === null ? null : Number(v));
const IDENT_SEPARATOR = "/";

function assertLister(user: Lister) {
  if (!isLister(user.role)) throw new SubmissionError("forbidden");
}

// ── Limits ──────────────────────────────────────────────────────────────────
// No limit on active listings (milestone 6 decision). Instead: at most 10 drafts
// per user (storage), and at most `submissionsPerDay` submissions per rolling 24 h.

const DAY_MS = 24 * 60 * 60 * 1000;

async function draftCount(db: Knex, userId: number): Promise<number> {
  const r = await db("listings").where({ owner_id: userId, status: "draft" }).count({ n: "*" }).first();
  return Number(r?.n ?? 0);
}

/**
 * Submissions in the last 24 h: listings whose commission terms were accepted
 * (that happens exactly at submission) in the window. Counted from the
 * database, so a restart does not reset it. Returns the oldest one too, to
 * tell the lister when the next submission is allowed.
 */
async function recentSubmissions(db: Knex, userId: number, now: Date): Promise<{ count: number; oldest: Date | null }> {
  const r = await db("listings")
    .where({ owner_id: userId })
    .where("commission_terms_accepted_at", ">", new Date(now.getTime() - DAY_MS))
    .count({ n: "*" })
    .min({ oldest: "commission_terms_accepted_at" })
    .first();
  return { count: Number(r?.n ?? 0), oldest: r?.oldest ? new Date(r.oldest) : null };
}

/** Where the lister stands: drafts (≤ 10) and submissions in the last 24 h. */
export async function getListerLimits(deps: Pick<SubmissionDeps, "db" | "submissionsPerDay" | "now">, user: Lister) {
  const now = deps.now?.() ?? new Date();
  const perDay = deps.submissionsPerDay ?? DEFAULT_SUBMISSIONS_PER_DAY;
  const [drafts, recent, gate] = await Promise.all([draftCount(deps.db, user.id), recentSubmissions(deps.db, user.id, now), listingSubmitBlock(deps.db, user.id, todayIn(undefined, now))]);
  return {
    // Why submitting is not possible now (drafts can still be saved), and the agent's office licence.
    submitBlock: gate.block,
    license: gate.license ? { state: gate.license.status.state, expiresOn: gate.license.status.expiresOn, graceUntil: gate.license.status.graceUntil } : null,
    drafts,
    draftLimit: DRAFT_LIMIT,
    atDraftLimit: drafts >= DRAFT_LIMIT,
    submittedToday: recent.count,
    submissionsPerDay: perDay,
    atSubmissionLimit: recent.count >= perDay,
  };
}

// ── Drafts ──────────────────────────────────────────────────────────────────

/** Creates a draft from step 1. A lister with 10 drafts is refused. */
/**
 * Which countries a listing may be in (SPEC §7, owner decisions 2026-12-18), the first field of the location step:
 * - an office member's listing: the organization's countries (its office area's plus the ones the super_admin
 *   approved) that are active. With one, the member is never asked (`fixed`); with several, they pick one.
 *   An organization with no country at all is refused (`organization_country_missing`), never given a default.
 * - everyone else (owners, an agent with no organization): any active country, chosen by the lister.
 */
export type ListingCountryRule = { kind: "fixed"; code: string } | { kind: "choose"; codes: string[] };

export async function listingCountryRule(db: Knex | Knex.Transaction, organizationId: number | null): Promise<ListingCountryRule> {
  const active = (await listActiveCountries(db as Knex)).map((c) => c.code);
  if (organizationId === null) return { kind: "choose", codes: active };
  const own = await organizationCountries(db, organizationId);
  if (!own.length) throw new SubmissionError("organization_country_missing");
  const usable = own.filter((c) => active.includes(c));
  // Only inactive countries: the office's own one is kept so the create reports `country_inactive`, not a choice.
  if (usable.length <= 1) return { kind: "fixed", code: usable[0] ?? own[0]! };
  return { kind: "choose", codes: usable };
}

/** The country rule for a lister's next listing (their organization's, else a free choice): the new-listing page. */
export async function listerCountryRule(db: Knex, user: Lister): Promise<ListingCountryRule> {
  return listingCountryRule(db, user.role === "agent" ? await activeOrganizationId(db, user.id) : null);
}

/**
 * The countries the lister may still pick for this listing on the location step (SPEC §7), or null when the
 * country is not a question: an office with one country, or a listing already submitted (fixed from then on).
 */
export async function draftCountryChoice(db: Knex, user: Lister, id: number): Promise<string[] | null> {
  const row = await ownedRow(db, user, id);
  if (row.status !== "draft") return null;
  try {
    const rule = await listingCountryRule(db, row.organization_id);
    return rule.kind === "choose" ? rule.codes : null;
  } catch (error) {
    if (error instanceof SubmissionError) return null;
    throw error;
  }
}

/**
 * Creates a draft. `chosenCountry` is the individual's country (the UI pre-fills it from the header's country and
 * the lister confirms it on the location step); an office member's draft ignores it and takes the office's.
 */
export async function createDraft(deps: SubmissionDeps, user: Lister, chosenCountry: string | null, type: TypeStep): Promise<number> {
  assertLister(user);
  return deps.db.transaction(async (trx) => {
    // Serialize this lister's creates/submits so two requests cannot both pass the limits.
    await trx("users").where({ id: user.id }).forUpdate().first("id");
    // A member's draft belongs to their organization from the start, so every member can work on it (SPEC §3.1).
    const organizationId = user.role === "agent" ? await activeOrganizationId(trx, user.id) : null;
    const rule = await listingCountryRule(trx, organizationId);
    const chosen = chosenCountry?.trim().toUpperCase() || null;
    // An office in several countries: a pre-fill outside them (the header's country) starts at the office's first
    // country, which the member confirms or changes on the location step. An individual's choice is taken as given
    // (an inactive one is refused below); without one there is no country.
    const officeFirst = organizationId !== null && rule.kind === "choose" ? rule.codes[0]! : null;
    const countryCode = rule.kind === "fixed" ? rule.code : chosen && (officeFirst === null || rule.codes.includes(chosen)) ? chosen : officeFirst;
    if (!countryCode) throw new SubmissionError("country_required");
    if (!(await isCountryActive(trx, countryCode))) throw new SubmissionError("country_inactive");
    if ((await draftCount(trx, user.id)) >= DRAFT_LIMIT) throw new SubmissionError("draft_limit");
    // A new property and its listing (SPEC §40.1a): the listing id is the draft's id everywhere from here.
    const ref = await insertListing(trx, {
      owner_id: user.id,
      organization_id: organizationId,
      country_code: countryCode,
      property_type: type.propertyType,
      listing_type: type.listingType,
      rent_period: type.rentPeriod,
      status: "draft",
    });
    return ref.id;
  });
}

export interface DraftRow {
  /** The listing id (the draft's id in every URL and API). */
  id: number;
  /** The listing's property (SPEC §40.1a): the asset's columns, identifiers and building are the property's. */
  property_id: number;
  owner_id: number;
  /** The lister organization (SPEC §3.1); null for a private owner's listing. */
  organization_id: number | null;
  status: ListingStatus;
  country_code: string;
  property_type: PropertyType;
  listing_type: ListingType;
  rent_period: RentPeriod | null;
  admin_area_id: number | null;
  land_zoning: LandZoning | null;
  apartment_style: ApartmentStyle | null;
  land_area_sqm: string | null;
  address: Record<string, string>;
  price: string | null;
  area_sqm: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floors: number | null;
  floor_number: number | null;
  age_years: number | null;
  parking: boolean;
  garden: boolean;
  pool: boolean;
  elevator: boolean;
  furnished: Furnished | null;
  amenities: string[];
  tenure: TenureKind | null;
  lease_years_remaining: number | null;
  service_charge: string | null;
  service_charge_period: ServiceChargePeriod | null;
  title_ar: string | null;
  title_en: string | null;
  description_ar: string | null;
  description_en: string | null;
  ownership_status: OwnershipStatus | null;
  shared_fraction_numerator: number | null;
  shared_fraction_denominator: number | null;
  shared_co_owners_count: number | null;
  area_basis: AreaBasis | null;
  land_area_basis: AreaBasis | null;
  construction_status: ConstructionStatus | null;
  expected_delivery_date: string | null;
  price_state: PriceState | null;
  registration_fee_exempt: boolean;
  lister_type: ListerType | null;
  assistant_filled: Record<string, unknown> | null;
  offers_visibility: OffersVisibility;
  slug: string | null;
  updated_at: Date;
  px: number | null;
  py: number | null;
  dx: number | null;
  dy: number | null;
}

const DRAFT_COLUMNS = [
  "id",
  "property_id",
  "owner_id",
  "organization_id",
  "status",
  "country_code",
  "property_type",
  "listing_type",
  "rent_period",
  "admin_area_id",
  "address",
  "price",
  "area_sqm",
  "land_area_sqm",
  "land_zoning",
  "apartment_style",
  "bedrooms",
  "bathrooms",
  "floors",
  "floor_number",
  "age_years",
  "parking",
  "garden",
  "pool",
  "elevator",
  "furnished",
  "amenities",
  "tenure",
  "lease_years_remaining",
  "service_charge",
  "service_charge_period",
  "title_ar",
  "title_en",
  "description_ar",
  "description_en",
  "ownership_status",
  "shared_fraction_numerator",
  "shared_fraction_denominator",
  "shared_co_owners_count",
  "area_basis",
  "land_area_basis",
  "construction_status",
  "expected_delivery_date",
  "price_state",
  "registration_fee_exempt",
  "lister_type",
  "assistant_filled",
  "offers_visibility",
  "slug",
  "updated_at",
];

/** The editing columns; the delivery date is read as `YYYY-MM-DD` text (no time zone shift). */
const LISTING_SIDE = new Set<string>(["id", "property_id", ...OFFER_COLUMNS]);
const DRAFT_COLUMNS_SQL = (db: Knex) => [
  ...DRAFT_COLUMNS.filter((c) => c !== "expected_delivery_date").map((c) => `${LISTING_SIDE.has(c) ? "l" : "p"}.${c}`),
  db.raw("to_char(p.expected_delivery_date, 'YYYY-MM-DD') AS expected_delivery_date"),
  db.raw("ST_X(p.point::geometry) AS px"),
  db.raw("ST_Y(p.point::geometry) AS py"),
  db.raw("ST_X(p.display_point::geometry) AS dx"),
  db.raw("ST_Y(p.display_point::geometry) AS dy"),
];

/** A listing joined with its property (SPEC §40.1a, OR-0b): offer columns from `l`, the asset from `p`. */
const listingWithProperty = (db: Knex) => db("listings as l").join("properties as p", "p.id", "l.property_id");

/**
 * The lister's own listing, or a listing of the organization they are an active member of (every member manages
 * the organization's listings, SPEC §3.1); else not_found (someone else's listings are indistinguishable from
 * missing ones).
 */
async function ownedRow(db: Knex, user: Lister, id: number, lock = false): Promise<DraftRow> {
  const row = await listingRow(db, id, lock);
  if (!row || !(await canManageListing(db, user, row))) throw new SubmissionError("not_found");
  return row;
}

/** The holder of a private listing, or an active member of the listing's organization. A removed member loses access at once. */
export async function canManageListing(db: Knex | Knex.Transaction, user: Pick<Lister, "id">, row: { owner_id: number; organization_id: number | null }): Promise<boolean> {
  if (row.organization_id === null) return row.owner_id === user.id;
  return (await activeOrganizationId(db, user.id)) === row.organization_id;
}

/**
 * Any listing's editing row (true pin included), with no ownership check: the wizard checks the owner, and
 * staff edits (milestone 7d, `staffEditService`) check scope and rights first. Null if missing.
 */
export async function listingRow(db: Knex, id: number, lock = false): Promise<DraftRow | null> {
  const q = listingWithProperty(db)
    .where("l.id", id)
    .first(
      ...DRAFT_COLUMNS_SQL(db),
    );
  if (lock) q.forUpdate();
  const row = (await q) as DraftRow | undefined;
  if (!row) return null;
  row.country_code = row.country_code.trim();
  return row;
}

/** Applies one wizard step to a listing row (type, location, details); field problems go to `errors`. */
export async function applyStep(trx: Knex, row: DraftRow, input: Exclude<SaveStep, { step: "review" | "intake" | "assistant" }>, errors: FieldErrors): Promise<void> {
  if (input.step === "type") await saveType(trx, row, input.data);
  else if (input.step === "location") await saveLocation(trx, row, input.data, errors);
  else await saveDetails(trx, row, input.data, errors);
}

/** Removes one photo or floor plan of a listing (inside the caller's transaction); returns its files to delete after commit. */
export async function removeImage(trx: Knex, id: number, imageId: number): Promise<{ url: string; thumbnail_url: string } | null> {
  const img = await trx("property_images").where({ id: imageId, listing_id: id }).first("url", "thumbnail_url", "kind");
  if (!img) return null;
  await trx("property_images").where({ id: imageId }).delete();
  // The rest of the same kind close up (photos keep their cover first; floor plans have their own order).
  const rest = await trx("property_images").where({ listing_id: id, kind: img.kind }).orderBy("order_index").pluck("id");
  await renumber(trx, rest as number[]);
  return { url: img.url as string, thumbnail_url: img.thumbnail_url as string };
}

/** Sets a listing's photo order; false when `ids` is not exactly its photos (floor plans are not part of it). */
export async function setImageOrder(trx: Knex, id: number, ids: number[]): Promise<boolean> {
  const current = (await trx("property_images").where({ listing_id: id, kind: "photo" }).pluck("id")) as number[];
  const same = ids.length === current.length && new Set(ids).size === ids.length && ids.every((i) => current.includes(i));
  if (!same) return false;
  await renumber(trx, ids);
  return true;
}

/** The lister's listing while they may edit it: a draft, or a listing returned for changes (SPEC §4.2). */
async function ownedDraft(db: Knex, user: Lister, id: number, lock = false): Promise<DraftRow> {
  const row = await ownedRow(db, user, id, lock);
  if (!(EDITABLE_LISTING_STATUSES as readonly string[]).includes(row.status)) throw new SubmissionError("not_editable");
  return row;
}

/** Identifier settings for the country: `field_key` → scheme. */
async function identifierSchemes(db: Knex, fields: CountryAddressField[]): Promise<Map<string, IdentifierScheme>> {
  const out = new Map<string, IdentifierScheme>();
  for (const f of fields.filter((f) => f.kind === "identifier")) {
    const scheme = await getIdentifierScheme(db, f.field_key);
    if (scheme) out.set(f.field_key, scheme);
  }
  return out;
}

/**
 * Stored identifier → the form's input. Key schemes (the DLS parcel) keep their parts; rows saved before the
 * DLS format (`needs_dls_numbers`) come back empty, so the lister enters the numbers. Older multi-part values
 * are split back (optional parts are last).
 */
function identifierToInput(
  scheme: IdentifierScheme,
  row: { value: string; parts: Record<string, string> | null; needs_dls_numbers: boolean },
  propertyType: PropertyType,
): string | Record<string, string> {
  const value = row.value;
  if (!scheme.parts) return value;
  if (row.needs_dls_numbers) return {};
  if (row.parts) {
    const unit = typeConfig(propertyType).unit;
    return Object.fromEntries(Object.entries(row.parts).filter(([k]) => k !== "apartment" || unit));
  }
  const parts = scheme.parts.filter((p) => p.key !== "apartment" || typeConfig(propertyType).unit);
  const values = value.split(IDENT_SEPARATOR);
  const out: Record<string, string> = {};
  parts.forEach((p, i) => {
    if (values[i] !== undefined) out[p.key] = values[i]!;
  });
  return out;
}

function round6(v: number) {
  return Number(Number(v).toFixed(6));
}

function toView(
  row: DraftRow,
  extra: {
    path: DraftView["location"]["areaPath"];
    identifiers: DraftView["identifiers"];
    identifiersNeedingDls: string[];
    images: DraftView["images"];
    floorPlans: DraftView["floorPlans"];
    intake: Pick<IntakeView, "paymentPlan" | "finishes" | "previousAskingPrice">;
  },
): DraftView {
  const view: DraftView = {
    id: row.id,
    status: row.status,
    countryCode: row.country_code,
    propertyType: row.property_type,
    listingType: row.listing_type,
    rentPeriod: row.rent_period,
    location: {
      point: row.px !== null && row.py !== null ? { lng: round6(row.px), lat: round6(row.py) } : null,
      displayPoint: row.dx !== null && row.dy !== null ? { lng: round6(row.dx), lat: round6(row.dy) } : null,
      areaPath: extra.path,
    },
    address: Object.fromEntries(Object.entries(row.address ?? {}).filter(([, v]) => typeof v === "string")),
    identifiers: extra.identifiers,
    identifiersNeedingDls: extra.identifiersNeedingDls,
    details: {
      price: num(row.price),
      areaSqm: num(row.area_sqm),
      landAreaSqm: num(row.land_area_sqm),
      landZoning: row.land_zoning,
      apartmentStyle: row.apartment_style,
      bedrooms: row.bedrooms,
      bathrooms: row.bathrooms,
      floors: row.floors,
      floorNumber: row.floor_number,
      ageYears: row.age_years,
      parking: row.parking,
      garden: row.garden,
      pool: row.pool,
      elevator: row.elevator,
      furnished: row.furnished,
      amenities: (row.amenities ?? []).filter((a): a is AmenityTag => (AMENITY_TAGS as readonly string[]).includes(a)),
      tenure: row.tenure,
      leaseYearsRemaining: row.lease_years_remaining,
      serviceCharge: row.service_charge === null ? null : Number(row.service_charge),
      serviceChargePeriod: row.service_charge_period,
      titleAr: row.title_ar,
      titleEn: row.title_en,
      descriptionAr: row.description_ar,
      descriptionEn: row.description_en,
    },
    intake: {
      ownershipStatus: row.ownership_status,
      sharedFractionNumerator: row.shared_fraction_numerator,
      sharedFractionDenominator: row.shared_fraction_denominator,
      sharedCoOwnersCount: row.shared_co_owners_count,
      areaBasis: row.area_basis,
      landAreaBasis: row.land_area_basis,
      constructionStatus: row.construction_status,
      expectedDeliveryDate: row.expected_delivery_date,
      priceState: row.price_state,
      registrationFeeExempt: row.registration_fee_exempt,
      listerType: row.lister_type,
      ...extra.intake,
    },
    assistantFilled: {},
    offersVisibility: row.offers_visibility,
    images: extra.images,
    floorPlans: extra.floorPlans,
    slug: row.slug,
    updatedAt: row.updated_at.toISOString(),
  };
  // The "assistant filled" marks (SPEC §7, §37.3): only fields that still hold the value the lister confirmed.
  view.assistantFilled = stillFilled(view, row.assistant_filled);
  return view;
}

interface ImageRow {
  id: number;
  kind: ImageKind;
  url: string;
  thumbnail_url: string;
  width: number;
  height: number;
}
const imageView = (i: ImageRow): DraftView["images"][number] => ({ id: i.id, url: i.url, thumbnailUrl: i.thumbnail_url, width: i.width, height: i.height });

export async function buildView(db: Knex, row: DraftRow): Promise<DraftView> {
  const fields = await getCountryAddressFields(db, row.country_code);
  const schemes = await identifierSchemes(db, fields);
  // Called with a transaction too (staff edits, resubmission): one connection, so the queries run in turn there.
  const [path, idRows, images, plan, finishes, history] = await allQueries(db, [
    () => (row.admin_area_id ? getAreaPath(db, row.admin_area_id) : Promise.resolve([])),
    () => db("property_identifiers").where({ property_id: row.property_id }).select("scheme", "value", "parts", "needs_dls_numbers"),
    () => db("property_images").where({ listing_id: row.id }).orderBy(["kind", "order_index"]).select("id", "kind", "url", "thumbnail_url", "width", "height"),
    () => db("listing_payment_plans").where({ listing_id: row.id }).first(...PLAN_COLUMNS),
    () => db("listing_finishes").where({ listing_id: row.id }).first(...FINISH_COLUMNS),
    // The listing's own asking-price history (SPEC §28.2): `reduced` is read against it, never a stored old price.
    () => db("price_history").where({ listing_id: row.id }).max({ m: "price" }).first(),
  ] as const);
  const identifiers: DraftView["identifiers"] = {};
  const needingDls: string[] = [];
  for (const r of idRows as Array<{ scheme: string; value: string; parts: Record<string, string> | null; needs_dls_numbers: boolean }>) {
    const scheme = schemes.get(r.scheme);
    if (scheme) identifiers[r.scheme] = identifierToInput(scheme, r, row.property_type);
    if (r.needs_dls_numbers) needingDls.push(r.scheme);
  }
  return toView(row, {
    path: path.map((a) => ({ id: a.id, level: a.level, nameAr: a.name_ar, nameEn: a.name_en })),
    identifiers,
    identifiersNeedingDls: needingDls,
    images: (images as ImageRow[]).filter((i) => i.kind === "photo").map(imageView),
    floorPlans: (images as ImageRow[]).filter((i) => i.kind === "floor_plan").map(imageView),
    intake: {
      paymentPlan: plan ? planView(plan as PlanRow) : null,
      finishes: finishes ? finishesView(finishes as FinishRow) : null,
      previousAskingPrice: num((history as { m: string | null } | undefined)?.m ?? null),
    },
  });
}

// ── Intake facts (SPEC §7, phase 1) ─────────────────────────────────────────

interface PlanRow {
  down_payment: string | null;
  monthly_installment: string | null;
  installment_months: number | null;
  delivery_linked_balance_pct: string | null;
}
interface FinishRow {
  fixture_brand: string | null;
  mixer_origin: NonNullable<IntakeView["finishes"]>["mixerOrigin"];
  security_door_type: NonNullable<IntakeView["finishes"]>["securityDoorType"];
  furniture_brand: string | null;
  furniture_has_warranty: boolean | null;
  home_systems_quality_index: number | null;
  finishes_notes: string | null;
}
const PLAN_COLUMNS = ["down_payment", "monthly_installment", "installment_months", "delivery_linked_balance_pct"] as const;
const FINISH_COLUMNS = ["fixture_brand", "mixer_origin", "security_door_type", "furniture_brand", "furniture_has_warranty", "home_systems_quality_index", "finishes_notes"] as const;

const planView = (r: PlanRow): NonNullable<IntakeView["paymentPlan"]> => ({
  downPayment: num(r.down_payment),
  monthlyInstallment: num(r.monthly_installment),
  installmentMonths: r.installment_months,
  deliveryLinkedBalancePct: num(r.delivery_linked_balance_pct),
});
const finishesView = (r: FinishRow): NonNullable<IntakeView["finishes"]> => ({
  fixtureBrand: r.fixture_brand,
  mixerOrigin: r.mixer_origin,
  securityDoorType: r.security_door_type,
  furnitureBrand: r.furniture_brand,
  furnitureHasWarranty: r.furniture_has_warranty,
  homeSystemsQualityIndex: r.home_systems_quality_index,
  finishesNotes: r.finishes_notes,
});

/** Free-text intake fields checked for contact details at submit (SPEC §8.1), like the title and description. */
export const INTAKE_TEXT_FIELDS = ["fixture_brand", "furniture_brand", "finishes_notes"] as const;

/** The lister's draft for the wizard (or a non-draft of theirs, read-only, e.g. just submitted). */
export async function getDraft(db: Knex, user: Lister, id: number): Promise<DraftView> {
  const view = await buildView(db, await ownedRow(db, user, id));
  // Another lister's listing now holds this closed listing's property (SPEC §40.1a "Creating"): its lister sees only
  // the listing's own text, photos and price, never the property's pin, address, identifiers or details.
  const detached = (await db("listings").where({ id }).first("property_detached_at")) as { property_detached_at: Date | null } | undefined;
  return detached?.property_detached_at ? withoutProperty(view) : view;
}

/** A listing's editing view with nothing of its property (SPEC §40.1a): the offer only. */
export function withoutProperty(view: DraftView): DraftView {
  const d = view.details;
  return {
    ...view,
    location: { point: null, displayPoint: null, areaPath: [] },
    address: {},
    identifiers: {},
    identifiersNeedingDls: [],
    details: {
      ...d,
      areaSqm: null,
      landAreaSqm: null,
      landZoning: null,
      apartmentStyle: null,
      bedrooms: null,
      bathrooms: null,
      floors: null,
      floorNumber: null,
      ageYears: null,
      parking: false,
      garden: false,
      pool: false,
      elevator: false,
      furnished: null,
      amenities: [],
      tenure: null,
      leaseYearsRemaining: null,
      serviceCharge: null,
      serviceChargePeriod: null,
    },
    intake: { ...view.intake, areaBasis: null, landAreaBasis: null, constructionStatus: null, expectedDeliveryDate: null },
    assistantFilled: {},
  };
}

/**
 * Any listing as the editing view (all fields, true pin, photos, identifiers), with no
 * ownership check: for the back-office review (callers check scope first). Null if missing.
 */
export async function listingViewById(db: Knex, id: number): Promise<DraftView | null> {
  const row = (await listingWithProperty(db)
    .where("l.id", id)
    .first(
      ...DRAFT_COLUMNS_SQL(db),
    )) as DraftRow | undefined;
  if (!row) return null;
  row.country_code = row.country_code.trim();
  return buildView(db, row);
}

/**
 * One fingerprint per returnable field (SPEC §4.2): a hash of the field's current values, so a
 * resubmit can tell whether the lister changed what the reviewer asked for. Stored when a listing
 * is returned; holds no values itself. `phoneHash` is the listing's keyed phone hash.
 */
export function fieldFingerprints(view: DraftView, phoneHash: string | null): Record<ReturnField, string> {
  const d = view.details;
  const i = view.intake;
  // Intake facts (SPEC §7) join "features" and "price" only when stated, so earlier fingerprints keep their hashes.
  const stated = (values: unknown[]) => (values.some((v) => v !== null && v !== false && v !== undefined) ? [values] : []);
  const intakeFeatures = stated([
    i.ownershipStatus,
    i.sharedFractionNumerator,
    i.sharedFractionDenominator,
    i.sharedCoOwnersCount,
    i.areaBasis,
    i.landAreaBasis,
    i.constructionStatus,
    i.expectedDeliveryDate,
    i.finishes,
  ]);
  const intakePrice = stated([i.priceState, i.paymentPlan, i.registrationFeeExempt]);
  const parts: Record<ReturnField, unknown> = {
    // New fields join the fingerprint only when set, so listings returned before they existed keep their hashes.
    type: [view.propertyType, view.listingType, view.rentPeriod, ...(view.details.landZoning ? [view.details.landZoning] : [])],
    title: [d.titleAr ?? "", d.titleEn ?? ""],
    description: [d.descriptionAr ?? "", d.descriptionEn ?? ""],
    price: intakePrice.length ? [d.price, ...intakePrice] : d.price,
    features: [
      d.areaSqm,
      d.bedrooms,
      d.bathrooms,
      d.floors,
      d.floorNumber,
      d.ageYears,
      d.parking,
      d.garden,
      d.pool,
      d.elevator,
      d.furnished,
      ...(d.landAreaSqm !== null || d.apartmentStyle !== null ? [d.landAreaSqm, d.apartmentStyle] : []),
      ...intakeFeatures,
      ...stated([d.tenure, d.leaseYearsRemaining, d.serviceCharge, d.serviceChargePeriod]),
    ],
    amenities: [...d.amenities].sort(),
    location: view.location.point,
    address: Object.entries(view.address).sort(([a], [b]) => a.localeCompare(b)),
    identifiers: Object.entries(view.identifiers).sort(([a], [b]) => a.localeCompare(b)),
    photos: view.images.map((i) => i.id),
    phone: phoneHash,
  };
  const out = {} as Record<ReturnField, string>;
  for (const key of Object.keys(RETURN_FIELDS) as ReturnField[]) {
    out[key] = createHash("sha256").update(JSON.stringify(parts[key] ?? null)).digest("base64url").slice(0, 22);
  }
  return out;
}

/** Text fields checked for contact details (SPEC §8.1). */
export const CONTACT_TEXT_FIELDS = ["title_ar", "title_en", "description_ar", "description_en"] as const;
export type ContactTextField = (typeof CONTACT_TEXT_FIELDS)[number];

/** Contact details found in a listing's text: per field, the kinds and positions (never the text). */
export function contactFindings(texts: Record<ContactTextField, string | null>): Record<string, string> {
  return textContactFindings(texts);
}

/** The same check over any named text fields (the intake's fit-out text too). */
export function textContactFindings(texts: Record<string, string | null>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [f, text] of Object.entries(texts)) {
    const found = detectContacts(text ?? "");
    if (found.length) out[f] = found.map((m) => `${m.kind}@${m.start}-${m.end}`).join(",");
  }
  return out;
}

/** The lister's drafts and their organization's, newest first (to continue one). */
export async function listDrafts(db: Knex, user: Lister) {
  const organizationId = await activeOrganizationId(db, user.id);
  const rows = await db("listings as l")
    .join("properties as p", "p.id", "l.property_id")
    .where((w) => {
      w.where((own) => own.where("l.owner_id", user.id).whereNull("l.organization_id"));
      if (organizationId !== null) w.orWhere("l.organization_id", organizationId);
    })
    .where("l.status", "draft")
    .orderBy("l.updated_at", "desc")
    .select(
      "l.id",
      "p.property_type",
      "l.listing_type",
      "l.title_ar",
      "l.title_en",
      "l.updated_at",
      db.raw("(SELECT i.thumbnail_url FROM property_images i WHERE i.listing_id = l.id AND i.kind = 'photo' ORDER BY i.order_index LIMIT 1) AS thumbnail_url"),
    );
  return rows.map((r: { id: number; property_type: PropertyType; listing_type: ListingType; title_ar: string | null; title_en: string | null; updated_at: Date; thumbnail_url: string | null }) => ({
    id: r.id,
    propertyType: r.property_type,
    listingType: r.listing_type,
    titleAr: r.title_ar,
    titleEn: r.title_en,
    updatedAt: r.updated_at.toISOString(),
    thumbnailUrl: r.thumbnail_url,
  }));
}

// ── Saving steps ────────────────────────────────────────────────────────────

/** Saves one step of a draft. Invalid fields are reported and left unchanged; valid ones are saved. */
export async function saveStep(deps: SubmissionDeps, user: Lister, id: number, input: SaveStep): Promise<{ draft: DraftView; fieldErrors: FieldErrors }> {
  assertLister(user);
  const fieldErrors: FieldErrors = {};
  await deps.db.transaction(async (trx) => {
    const row = await ownedDraft(trx, user, id, true);
    switch (input.step) {
      case "type":
        await saveType(trx, row, input.data);
        break;
      case "location":
        await saveLocation(trx, row, input.data, fieldErrors);
        break;
      case "details":
        await saveDetails(trx, row, input.data, fieldErrors);
        break;
      case "intake":
        // While the flag is off the step does not exist (SPEC §32: endpoints act as if absent).
        if (!(deps.intakeEnabled ?? listingIntakeEnabled({ user, country: row.country_code }))) throw new SubmissionError("invalid_input");
        await saveIntake(trx, row, input.data, fieldErrors);
        break;
      case "assistant":
        // While the assistant is off the step does not exist (SPEC §32).
        if ((deps.assistant?.config === undefined ? listingAssistantConfig() : deps.assistant.config) === null) throw new SubmissionError("invalid_input");
        await saveAssistantMarks(trx, row, input.data.filled);
        break;
      case "review":
        if (input.data.offersVisibility) await updateListing(trx, row, { offers_visibility: input.data.offersVisibility });
        break;
    }
    // The match check (SPEC §40.1a, flag `duplicate_match_check`): the location step of a draft is "create" (an exact
    // match may link the draft to an existing property first); an edit of location, type, area or floor re-checks.
    if (input.step === "location" && row.status === "draft") await linkDraftAtCreate(trx, row, user.id);
    if (matchRelevant(input)) await runMatchCheck(trx, id, { trigger: input.step === "location" && row.status === "draft" ? "create" : "edit" });
    // A returned listing's edit re-checks its risk flags (SPEC §31.1; drafts are checked on submit).
    if (row.status !== "draft") await refreshListingRisk(trx, id, { neighbours: true });
  });
  return { draft: await getDraft(deps.db, user, id), fieldErrors };
}

/** Whether a save changes what the match check reads: location, type, area or floor (SPEC §40.1a). */
export function matchRelevant(input: { step: string; data?: unknown }): boolean {
  if (input.step === "type" || input.step === "location") return true;
  if (input.step !== "details") return false;
  const d = (input.data ?? {}) as Record<string, unknown>;
  return d.areaSqm !== undefined || d.landAreaSqm !== undefined || d.floorNumber !== undefined;
}

/**
 * The fields the lister confirmed from the listing assistant (SPEC §37.3), with the values confirmed: replaces
 * the stored map. Keys outside the assistant's catalog or not used by the listing's type are dropped. Only marks;
 * the values themselves are saved by the details and intake steps, with their checks.
 */
async function saveAssistantMarks(trx: Knex, row: DraftRow, filled: Record<string, string | number | boolean>): Promise<void> {
  const kept: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(filled)) {
    const field = assistantFieldSchema.safeParse(key);
    if (field.success && assistantFieldApplies(field.data, row.property_type, row.listing_type)) kept[field.data] = value;
  }
  await updateListing(trx, row, { assistant_filled: JSON.stringify(kept) });
}

/** The country the pin is in, among the active countries and the listing's own; null when in none of them. */
async function countryOfPin(db: Knex | Knex.Transaction, countryCode: string, point: { lng: number; lat: number }): Promise<string | null> {
  const codes = new Set((await listActiveCountries(db as Knex)).map((c) => c.code));
  codes.add(countryCode);
  return findCountryAt(db as Knex, point, [...codes]);
}

/** The pin is in the listing's own country (SPEC §7): checked on save and again on submit. */
export async function pinCountryMatches(db: Knex | Knex.Transaction, countryCode: string, point: { lng: number; lat: number }): Promise<boolean> {
  return (await countryOfPin(db, countryCode, point)) === countryCode;
}

/** Columns of the detail fields, cleared when the type no longer has them (SPEC §4.1). */
const DETAIL_COLUMNS: Record<keyof typeof DETAIL_FIELD_OF, { column: string; empty: unknown }> = {
  bedrooms: { column: "bedrooms", empty: null },
  bathrooms: { column: "bathrooms", empty: null },
  floors: { column: "floors", empty: null },
  floorNumber: { column: "floor_number", empty: null },
  ageYears: { column: "age_years", empty: null },
  furnished: { column: "furnished", empty: null },
  parking: { column: "parking", empty: false },
  garden: { column: "garden", empty: false },
  pool: { column: "pool", empty: false },
  elevator: { column: "elevator", empty: false },
  amenities: { column: "amenities", empty: [] },
};

/** Clears what the type does not have: detail fields, zoning, apartment style, land area (SPEC §4.1). */
export function clearedForType(type: PropertyType): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, { column, empty }] of Object.entries(DETAIL_COLUMNS)) {
    if (!detailApplies(type, key as keyof DetailsStep)) out[column] = empty;
  }
  if (type !== "land") out.land_zoning = null;
  if (type !== "apartment") out.apartment_style = null;
  if (!typeConfig(type).ownPlot) Object.assign(out, { land_area_sqm: null, land_area_basis: null });
  // Intake facts (SPEC §7): bare land has no construction status (its fit-out is removed in `saveType`).
  if (!hasBuilding(type)) Object.assign(out, { construction_status: null, expected_delivery_date: null });
  // Tenure and service charge (SPEC §4.1, 7g).
  if (!hasTenure(type)) Object.assign(out, { tenure: null, lease_years_remaining: null });
  if (!hasServiceCharge(type)) Object.assign(out, { service_charge: null, service_charge_period: null });
  return out;
}

async function saveType(trx: Knex, row: DraftRow, data: TypeStep) {
  await updateListing(trx, row, {
    property_type: data.propertyType,
    listing_type: data.listingType,
    rent_period: data.rentPeriod,
    ...(data.propertyType !== row.property_type ? clearedForType(data.propertyType) : {}),
  });
  // A unit retyped to a non-unit type leaves its building (and the reverse joins one), SPEC §4.3.
  if (data.propertyType !== row.property_type) await syncLocationGroup(trx, row.property_id);
  // Intake blocks the new type or listing type cannot have: fit-out on land, a payment plan off a sale.
  if (!hasBuilding(data.propertyType)) await trx("listing_finishes").where({ listing_id: row.id }).delete();
  if (!hasPaymentPlan(data.listingType)) await trx("listing_payment_plans").where({ listing_id: row.id }).delete();
}

/**
 * The individual's country choice (SPEC §7, first field of the location step). Only a draft (fixed once submitted
 * for review: changing it later is a new listing) and only an individual's listing (an office's takes the office's
 * country). A change clears what belongs to the old country: the pin and its area, the address, the identifiers,
 * the tenure, and a price or service charge with more decimals than the new currency has. Returns the row as it is
 * after the change.
 */
async function saveCountry(trx: Knex, row: DraftRow, slug: string, errors: FieldErrors): Promise<DraftRow> {
  const code = slug.toUpperCase();
  if (code === row.country_code) return row;
  if (row.status !== "draft") {
    errors.country = "fixed";
    return row;
  }
  const rule = await listingCountryRule(trx, row.organization_id);
  if (rule.kind === "fixed") {
    errors.country = "organization";
    return row;
  }
  if (!rule.codes.includes(code)) {
    errors.country = "not_offered";
    return row;
  }
  const info = await getCountrySubmissionInfo(trx, code);
  const fits = (v: string | null) => v === null || (info !== null && hasAtMostDecimals(Number(v), info.currencyDecimals));
  const update: Record<string, unknown> = {
    country_code: code,
    point: null,
    display_point: null,
    admin_area_id: null,
    address: JSON.stringify({}),
    tenure: null,
    lease_years_remaining: null,
    ...(fits(row.price) ? {} : { price: null }),
    ...(fits(row.service_charge) ? {} : { service_charge: null, service_charge_period: null }),
  };
  await trx("property_identifiers").where({ property_id: row.property_id }).delete();
  await updateListing(trx, row, update);
  return { ...row, country_code: code, px: null, py: null, admin_area_id: null, address: {}, tenure: null, lease_years_remaining: null } as DraftRow;
}

async function saveLocation(trx: Knex, row: DraftRow, data: LocationStep, errors: FieldErrors) {
  if (data.country !== undefined) row = await saveCountry(trx, row, data.country, errors);
  const update: Record<string, unknown> = {};

  if (data.point === null) {
    Object.assign(update, { point: null, display_point: null, admin_area_id: null });
  } else if (data.point) {
    const point = data.point;
    const old = row.px !== null && row.py !== null ? { lng: round6(row.px), lat: round6(row.py) } : null;
    const pinMoved = !old || old.lng !== round6(point.lng) || old.lat !== round6(point.lat);
    if (pinMoved) {
      // The pin must be in the listing's country (SPEC §7, owner decision 2026-12-18): checked against every
      // active country, so a pin inside a neighbour is refused even within the nearest-area distance.
      const pinCountry = await countryOfPin(trx, row.country_code, point);
      const match = pinCountry === row.country_code ? await findAdminAreaForPoint(trx, row.country_code, point) : null;
      if (pinCountry !== null && pinCountry !== row.country_code) {
        errors.point = "outside_country";
      } else if (!match) {
        errors.point = "out_of_area";
      } else {
        // Every listing is public as an approximate area (milestone 6 decision): the public point is
        // computed once per pin move and stored (SPEC §4.3), never per request.
        const pointSql = "ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography";
        const display = offsetPointSql(pointSql);
        Object.assign(update, {
          admin_area_id: match.areaId,
          location_precision: "approximate",
          point: trx.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [point.lng, point.lat]),
          display_point: trx.raw(display.sql, [point.lng, point.lat, ...display.bindings]),
        });
      }
    }
  }

  const fields = await getCountryAddressFields(trx, row.country_code);
  if (data.address) {
    const typed = fields.filter((f) => f.kind === "text" || f.kind === "number");
    const schema = buildAddressSchema(typed).partial();
    const next: Record<string, string> = { ...(row.address ?? {}) };
    for (const [key, raw] of Object.entries(data.address)) {
      if (!typed.some((f) => f.field_key === key)) {
        errors[`address.${key}`] = "unknown";
        continue;
      }
      if (!raw.trim()) {
        delete next[key];
        continue;
      }
      const parsed = schema.safeParse({ [key]: raw });
      if (parsed.success) next[key] = (parsed.data as Record<string, string>)[key]!;
      else errors[`address.${key}`] = "invalid";
    }
    update.address = JSON.stringify(next);
  }

  if (data.identifiers) {
    const schemes = await identifierSchemes(trx, fields);
    for (const [key, input] of Object.entries(data.identifiers)) {
      const scheme = schemes.get(key);
      if (!scheme) {
        errors[`identifiers.${key}`] = "unknown";
        continue;
      }
      const empty = typeof input === "string" ? !input.trim() : Object.values(input).every((v) => !v?.trim());
      if (empty) {
        await trx("property_identifiers").where({ property_id: row.property_id, scheme: key }).delete();
        continue;
      }
      try {
        const n = normalizeIdentifier(scheme, input as IdentifierInput, row.property_type);
        const parts = n.parts ? JSON.stringify(n.parts) : null;
        const existing = await trx("property_identifiers").where({ property_id: row.property_id, scheme: key }).first("value_normalized", "needs_dls_numbers");
        // A verification (and its DLS check, SPEC §2.4) belongs to the value checked: it is cleared only when the value changes.
        const sameValue = existing && !existing.needs_dls_numbers && existing.value_normalized === n.value_normalized;
        await trx("property_identifiers")
          .insert({ property_id: row.property_id, country_code: row.country_code, scheme: key, value: n.value, value_normalized: n.value_normalized, parts })
          .onConflict(["property_id", "scheme"])
          .merge({
            value: n.value,
            value_normalized: n.value_normalized,
            parts,
            needs_dls_numbers: false,
            ...(sameValue ? {} : { verified_by: null, verified_at: null }),
          });
      } catch (error) {
        if (!(error instanceof IdentifierError)) throw error;
        errors[`identifiers.${key}${error.part ? `.${error.part}` : ""}`] = error.code;
      }
    }
  }

  if (Object.keys(update).length) await updateListing(trx, row, update);
  // Units share their building's public point (SPEC §4.3): after the pin or the parcel identifier changed.
  await syncLocationGroup(trx, row.property_id);
}

async function saveDetails(trx: Knex, row: DraftRow, data: DetailsStep, errors: FieldErrors) {
  const country = await getCountrySubmissionInfo(trx, row.country_code);
  const update: Record<string, unknown> = {};
  if (data.price !== undefined) {
    if (data.price !== null && country && !hasAtMostDecimals(data.price, country.currencyDecimals)) errors.price = "decimals";
    else update.price = data.price;
  }
  // Fields the type does not have are refused, not saved (SPEC §4.1).
  for (const key of Object.keys(data) as Array<keyof DetailsStep>) {
    if (data[key] !== undefined && !detailApplies(row.property_type, key)) errors[key] = "not_applicable";
  }
  const applies = (key: keyof DetailsStep) => data[key] !== undefined && !errors[key];
  const map: Array<[keyof DetailsStep, string]> = [
    ["areaSqm", "area_sqm"],
    ["landAreaSqm", "land_area_sqm"],
    ["landZoning", "land_zoning"],
    ["apartmentStyle", "apartment_style"],
    ["bedrooms", "bedrooms"],
    ["bathrooms", "bathrooms"],
    ["floors", "floors"],
    ["floorNumber", "floor_number"],
    ["ageYears", "age_years"],
    ["parking", "parking"],
    ["garden", "garden"],
    ["pool", "pool"],
    ["elevator", "elevator"],
    ["furnished", "furnished"],
  ];
  for (const [key, column] of map) if (applies(key)) update[column] = data[key];
  // An area's basis (SPEC §7 intake) tags that value: it goes when the value goes.
  if (applies("areaSqm") && data.areaSqm === null) update.area_basis = null;
  if (applies("landAreaSqm") && data.landAreaSqm === null) update.land_area_basis = null;
  if (applies("amenities")) update.amenities = [...new Set(data.amenities)];
  await saveTenureAndCharge(trx, row, data, errors, update, country?.currencyDecimals ?? null);
  const text: Array<[keyof DetailsStep, string]> = [
    ["titleAr", "title_ar"],
    ["titleEn", "title_en"],
    ["descriptionAr", "description_ar"],
    ["descriptionEn", "description_en"],
  ];
  for (const [key, column] of text) {
    const v = data[key];
    if (v !== undefined) update[column] = typeof v === "string" && v.trim() ? v.trim() : null;
  }
  if (Object.keys(update).length) await updateListing(trx, row, update);
}

/**
 * Tenure and service charge (SPEC §4.1, 7g), all optional. The tenure must be one the country offers
 * (`countries.tenure_options`); lease years go with leasehold / usufruct only and are cleared otherwise. The
 * service charge is in the country's currency with its decimals, and it needs its period (both cleared together).
 */
async function saveTenureAndCharge(trx: Knex, row: DraftRow, data: DetailsStep, errors: FieldErrors, update: Record<string, unknown>, decimals: number | null): Promise<void> {
  const ok = (key: keyof DetailsStep) => data[key] !== undefined && !errors[key];
  if (ok("tenure")) {
    const offered = data.tenure === null ? [] : await getTenureOptions(trx, row.country_code);
    if (data.tenure !== null && !offered.includes(data.tenure!)) errors.tenure = "not_offered";
    else update.tenure = data.tenure;
  }
  const tenure = (update.tenure !== undefined ? update.tenure : row.tenure) as TenureKind | null;
  const isLease = tenure !== null && (LEASE_TENURES as readonly string[]).includes(tenure);
  if (!isLease) {
    if (row.lease_years_remaining !== null || update.tenure !== undefined) update.lease_years_remaining = null;
    if (data.leaseYearsRemaining != null) errors.leaseYearsRemaining = "not_applicable";
  } else if (ok("leaseYearsRemaining")) update.lease_years_remaining = data.leaseYearsRemaining;

  if (data.serviceCharge === undefined && data.serviceChargePeriod === undefined) return;
  if (ok("serviceCharge") && data.serviceCharge !== null && decimals !== null && !hasAtMostDecimals(data.serviceCharge!, decimals)) errors.serviceCharge = "decimals";
  if (errors.serviceCharge || errors.serviceChargePeriod) return;
  const charge = data.serviceCharge !== undefined ? data.serviceCharge : row.service_charge === null ? null : Number(row.service_charge);
  const period = data.serviceChargePeriod !== undefined ? data.serviceChargePeriod : row.service_charge_period;
  if (charge === null) Object.assign(update, { service_charge: null, service_charge_period: null });
  else if (!period) errors.serviceChargePeriod = "required";
  else Object.assign(update, { service_charge: charge, service_charge_period: period });
}

/**
 * Saves intake facts (SPEC §7, phase 1). Like the other steps, a refused field is reported and left unchanged and
 * the rest is saved. Facts the listing cannot have are refused (`not_applicable`); dependent values are cleared
 * with what they depend on (a full ownership drops the share; a ready building drops the delivery date).
 */
export async function saveIntake(trx: Knex, row: DraftRow, data: IntakeStepInput, errors: FieldErrors): Promise<void> {
  const update: Record<string, unknown> = {};
  const type = row.property_type;

  // Ownership: the share details exist only on a shared listing, and the fraction's parts go together.
  const status = data.ownershipStatus !== undefined ? data.ownershipStatus : row.ownership_status;
  if (data.ownershipStatus !== undefined) update.ownership_status = data.ownershipStatus;
  if (status !== "shared") {
    if (data.sharedFractionNumerator != null || data.sharedFractionDenominator != null || data.sharedCoOwnersCount != null) errors.sharedFraction = "not_applicable";
    Object.assign(update, { shared_fraction_numerator: null, shared_fraction_denominator: null, shared_co_owners_count: null });
  } else {
    if (data.sharedFractionNumerator !== undefined || data.sharedFractionDenominator !== undefined) {
      const n = data.sharedFractionNumerator !== undefined ? data.sharedFractionNumerator : row.shared_fraction_numerator;
      const d = data.sharedFractionDenominator !== undefined ? data.sharedFractionDenominator : row.shared_fraction_denominator;
      if (n === null && d === null) Object.assign(update, { shared_fraction_numerator: null, shared_fraction_denominator: null });
      else if (n !== null && d !== null && n < d) Object.assign(update, { shared_fraction_numerator: n, shared_fraction_denominator: d });
      // One part alone is kept client-side until the other is typed; an improper fraction is refused.
      else errors.sharedFraction = n !== null && d !== null ? "fraction" : "required";
    }
    if (data.sharedCoOwnersCount !== undefined) update.shared_co_owners_count = data.sharedCoOwnersCount;
  }

  // Each area's basis: only for an area the listing has.
  if (data.areaBasis !== undefined) update.area_basis = data.areaBasis;
  if (data.landAreaBasis !== undefined) {
    if (data.landAreaBasis !== null && !hasLandArea(type)) errors.landAreaBasis = "not_applicable";
    else update.land_area_basis = data.landAreaBasis;
  }

  // Construction: not for bare land; the delivery date only while under construction.
  if (data.constructionStatus !== undefined || data.expectedDeliveryDate !== undefined) {
    if (!hasBuilding(type)) {
      if (data.constructionStatus != null) errors.constructionStatus = "not_applicable";
      if (data.expectedDeliveryDate != null) errors.expectedDeliveryDate = "not_applicable";
    } else {
      const construction = data.constructionStatus !== undefined ? data.constructionStatus : row.construction_status;
      if (data.constructionStatus !== undefined) update.construction_status = data.constructionStatus;
      if (construction !== "under_construction") {
        if (data.expectedDeliveryDate != null) errors.expectedDeliveryDate = "not_applicable";
        update.expected_delivery_date = null;
      } else if (data.expectedDeliveryDate !== undefined) {
        update.expected_delivery_date = data.expectedDeliveryDate;
      }
    }
  }

  // Price state: `reduced` needs an earlier, higher asking price in the listing's own price history (SPEC §28.2).
  if (data.priceState !== undefined) {
    if (data.priceState === "reduced") {
      const history = (await trx("price_history").where({ listing_id: row.id }).max({ m: "price" }).first()) as { m: string | null } | undefined;
      if (!canMarkReduced(num(row.price), num(history?.m ?? null))) errors.priceState = "reduced_needs_history";
      else update.price_state = "reduced";
    } else {
      update.price_state = data.priceState;
    }
  }
  if (data.registrationFeeExempt !== undefined) update.registration_fee_exempt = data.registrationFeeExempt;
  if (data.listerType !== undefined) update.lister_type = data.listerType;

  // Payment plan (sale only), money in the listing's own currency and decimals (CLAUDE.md rule 5).
  if (data.paymentPlan === null) {
    await trx("listing_payment_plans").where({ listing_id: row.id }).delete();
  } else if (data.paymentPlan) {
    if (!hasPaymentPlan(row.listing_type)) {
      errors.paymentPlan = "not_applicable";
    } else {
      const country = await getCountrySubmissionInfo(trx, row.country_code);
      const plan = data.paymentPlan;
      const set: Record<string, unknown> = {};
      for (const [key, column] of [
        ["downPayment", "down_payment"],
        ["monthlyInstallment", "monthly_installment"],
      ] as const) {
        const v = plan[key];
        if (v === undefined) continue;
        if (v !== null && country && !hasAtMostDecimals(v, country.currencyDecimals)) errors[`paymentPlan.${key}`] = "decimals";
        else set[column] = v;
      }
      if (plan.installmentMonths !== undefined) set.installment_months = plan.installmentMonths;
      if (plan.deliveryLinkedBalancePct !== undefined) set.delivery_linked_balance_pct = plan.deliveryLinkedBalancePct;
      await trx("listing_payment_plans")
        .insert({ listing_id: row.id, property_id: row.property_id, ...set })
        .onConflict("listing_id")
        .merge({ ...set, updated_at: trx.fn.now() });
    }
  }

  // Fit-out (not for bare land). Furnishing is `properties.furnished`, saved by the details step.
  if (data.finishes === null) {
    await trx("listing_finishes").where({ listing_id: row.id }).delete();
  } else if (data.finishes) {
    if (!hasBuilding(type)) {
      errors.finishes = "not_applicable";
    } else {
      const f = data.finishes;
      const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() ? v.trim() : null);
      const set = Object.fromEntries(
        Object.entries({
          fixture_brand: text(f.fixtureBrand),
          mixer_origin: f.mixerOrigin,
          security_door_type: f.securityDoorType,
          furniture_brand: text(f.furnitureBrand),
          furniture_has_warranty: f.furnitureHasWarranty,
          home_systems_quality_index: f.homeSystemsQualityIndex,
          finishes_notes: text(f.finishesNotes),
        }).filter(([, v]) => v !== undefined),
      );
      await trx("listing_finishes")
        .insert({ listing_id: row.id, property_id: row.property_id, ...set })
        .onConflict("listing_id")
        .merge({ ...set, updated_at: trx.fn.now() });
    }
  }

  // Always touch the listing, so its version (`updated_at`) moves with its intake blocks too.
  await updateListing(trx, row, { ...update, updated_at: trx.fn.now() });
}

// ── Photos ──────────────────────────────────────────────────────────────────

/**
 * Processes and stores one photo (≤ 20 per listing) or floor plan (≤ 3, SPEC §4.4) for a draft. Floor plans are an
 * optional part of the listing-intake wizard: with its flag off the kind is refused as if it did not exist.
 */
export async function addImage(deps: SubmissionDeps, user: Lister, id: number, file: Buffer, kind: ImageKind = "photo"): Promise<DraftView["images"][number]> {
  assertLister(user);
  if (kind === "floor_plan" && !(deps.intakeEnabled ?? listingIntakeEnabled({ user }))) throw new SubmissionError("invalid_input");
  const max = kind === "photo" ? MAX_PHOTOS : MAX_FLOOR_PLANS;
  const tooMany = () => new SubmissionError(kind === "photo" ? "too_many_photos" : "too_many_floor_plans");
  // Cheap checks first, so a refused upload costs no image processing.
  const draft = await ownedDraft(deps.db, user, id);
  const existing = await deps.db("property_images").where({ listing_id: id, kind }).count({ n: "*" }).first();
  if (Number(existing?.n ?? 0) >= max) throw tooMany();

  const image = await processImage(file);
  const base = `listings/${id}/${randomUUID()}`;
  const url = await deps.storage.put(`${base}.webp`, image.full.data, "image/webp");
  let thumbUrl: string | null = null;
  try {
    thumbUrl = await deps.storage.put(`${base}-thumb.webp`, image.thumb.data, "image/webp");
    return await deps.db.transaction(async (trx) => {
      await ownedDraft(trx, user, id, true); // serializes uploads for this listing
      const r = await trx("property_images").where({ listing_id: id, kind }).count({ n: "*" }).max({ m: "order_index" }).first();
      if (Number(r?.n ?? 0) >= max) throw tooMany();
      const order = r?.m === null || r?.m === undefined ? 0 : Number(r.m) + 1;
      const [row] = await trx("property_images")
        .insert({ listing_id: id, property_id: draft.property_id, kind, url, thumbnail_url: thumbUrl, width: image.full.width, height: image.full.height, order_index: order })
        .returning(["id"]);
      await trx("listings").where({ id }).update({ updated_at: trx.fn.now() });
      return { id: row.id as number, url, thumbnailUrl: thumbUrl!, width: image.full.width, height: image.full.height };
    });
  } catch (error) {
    await deps.storage.deleteUrl(url);
    if (thumbUrl) await deps.storage.deleteUrl(thumbUrl);
    throw error;
  }
}

/** Removes a photo; the rest close up (the first stays the cover). */
export async function deleteImage(deps: SubmissionDeps, user: Lister, id: number, imageId: number): Promise<void> {
  assertLister(user);
  const removed = await deps.db.transaction(async (trx) => {
    await ownedDraft(trx, user, id, true);
    const img = await removeImage(trx, id, imageId);
    if (!img) throw new SubmissionError("not_found");
    return img;
  });
  await deps.storage.deleteUrl(removed.url);
  await deps.storage.deleteUrl(removed.thumbnail_url);
}

/** Sets the photo order: `ids` must be exactly the draft's photos; the first is the cover. */
export async function reorderImages(deps: SubmissionDeps, user: Lister, id: number, ids: number[]): Promise<void> {
  assertLister(user);
  await deps.db.transaction(async (trx) => {
    await ownedDraft(trx, user, id, true);
    if (!(await setImageOrder(trx, id, ids))) throw new SubmissionError("invalid_order");
  });
}

/** order_index 0..n-1 in the given order (the unique constraint is deferred, so swaps are fine). */
async function renumber(trx: Knex, ids: number[]) {
  for (const [i, imageId] of ids.entries()) await trx("property_images").where({ id: imageId }).update({ order_index: i });
}

/** Deletes a draft with its photos and identifiers. */
export async function deleteDraft(deps: SubmissionDeps, user: Lister, id: number): Promise<void> {
  assertLister(user);
  const files = await deps.db.transaction(async (trx) => {
    // Only drafts: a returned listing has a history (status, audit) and is archived instead (milestone 8).
    const draft = await ownedDraft(trx, user, id, true);
    if (draft.status !== "draft") throw new SubmissionError("not_editable");
    const imgs = (await trx("property_images").where({ listing_id: id }).select("url", "thumbnail_url")) as Array<{ url: string; thumbnail_url: string }>;
    // The listing goes with its photos, plans and price history (they cascade from it); its property (identifiers,
    // building place) goes too unless another listing still offers it (SPEC §40.1a).
    await trx("listings").where({ id }).delete();
    if (!(await trx("listings").where({ property_id: draft.property_id }).first("id"))) await trx("properties").where({ id: draft.property_id }).delete();
    return imgs.flatMap((i) => [i.url, i.thumbnail_url]);
  });
  for (const url of files) await deps.storage.deleteUrl(url);
}

// ── Review and submit ───────────────────────────────────────────────────────

export async function getRequirements(db: Knex, countryCode: string): Promise<SubmitRequirements> {
  const fields = await getCountryAddressFields(db, countryCode);
  return {
    requiredAddress: fields.filter((f) => (f.kind === "text" || f.kind === "number") && f.is_required).map((f) => f.field_key),
    requiredIdentifiers: fields.filter((f) => f.kind === "identifier" && f.is_required).map((f) => f.field_key),
  };
}

/**
 * Supervisors the lister may choose for their listing (SPEC §4.2): available ones whose scope covers
 * its area (name and title only). On a returned listing: who has it now, and whether the one
 * change of supervisor was already used.
 */
export async function listerSupervisorChoice(db: Knex, user: Lister, id: number) {
  assertLister(user);
  const row = await ownedDraft(db, user, id);
  const extra = (await db("listings").where({ id }).first("assigned_supervisor_id", "supervisor_changed_by_lister")) as {
    assigned_supervisor_id: number | null;
    supervisor_changed_by_lister: boolean;
  };
  const supervisors = await staffDirectory().assignable(db, { kind: "listing", adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id });
  const current = row.status === "returned" ? extra.assigned_supervisor_id : null;
  return {
    supervisors,
    currentId: current,
    // Once the change is used, a returned listing stays with its supervisor (the list shows only them).
    canChange: row.status !== "returned" || current === null || !extra.supervisor_changed_by_lister,
  };
}

/** Why the lister's listing was returned and what to change (null unless it is `returned`). */
export async function getReturnInfo(db: Knex, user: Lister, id: number): Promise<{ reason: string; fields: ReturnField[]; match: boolean } | null> {
  const row = await ownedRow(db, user, id);
  if (row.status !== "returned") return null;
  const r = (await db("listings").where({ id }).first("status_reason", "returned_fields")) as { status_reason: string | null; returned_fields: ReturnField[] | null };
  // Returned as "same property" by the match check (SPEC §40.1a): the lister sees only the fixed neutral text.
  if (r.status_reason === MATCH_RETURN_REASON) return { reason: "", fields: [], match: true };
  return { reason: r.status_reason ?? "", fields: r.returned_fields ?? [], match: false };
}

/** The `status_reason` of a listing returned as "same property" by the match check (SPEC §40.1a); shown as a fixed text. */
export const MATCH_RETURN_REASON = "duplicate_match";

/** The lister's profile phone, masked (never the number itself), or null if they have none. */
export async function maskedProfilePhone(deps: SubmissionDeps, user: Lister): Promise<string | null> {
  const row = await deps.db("users").where({ id: user.id }).first("phone_encrypted");
  if (!row?.phone_encrypted) return null;
  return maskPhone(decrypt(row.phone_encrypted, deps.phoneSecrets().encryptionKey));
}

/** Slug from category, type and the area's English slug (never the title, so no personal data in URLs). */
function slugFor(category: PropertyType, type: ListingType, areaSlug: string | undefined): string {
  return [category, type, areaSlug].filter(Boolean).join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Submits a draft → `pending` (SPEC §7, §19), recorded in the status history
 * and assigned to the area's supervisor (§4.2, §26). In one transaction: the
 * lister's row is locked (submission rate), the draft is re-validated in full, the
 * phone is stored encrypted, the payer type and the accepted terms are recorded.
 */
export async function submitDraft(deps: SubmissionDeps, user: Lister, id: number, input: SubmitInput): Promise<void> {
  assertLister(user);
  if (input.termsVersion !== COMMISSION_TERMS_VERSION) throw new SubmissionError("terms_outdated");
  const now = deps.now?.() ?? new Date();
  const perDay = deps.submissionsPerDay ?? DEFAULT_SUBMISSIONS_PER_DAY;

  await deps.db.transaction(async (trx) => {
    const userRow = await trx("users").where({ id: user.id }).forUpdate().first("id", "role", "phone_encrypted", "phone_hash");
    if (!userRow) throw new SubmissionError("forbidden");
    const row = await ownedDraft(trx, user, id, true);
    // Listings are submitted only in an active market, whatever country the lister's phone is from.
    if (!(await isCountryActive(trx, row.country_code))) throw new SubmissionError("country_inactive");
    // Pending agent registration, or an office licence past its grace period (SPEC §3): no submit or resubmit.
    const gate = await listingSubmitBlock(trx, user.id, todayIn(undefined, now));
    if (gate.block) throw new SubmissionError(gate.block);
    // A returned listing is resubmitted (SPEC §4.2): same supervisor unless the lister changes it (once),
    // only after the requested fields changed, and it does not count as a new submission.
    const resubmit = row.status === "returned";
    const moderation = resubmit
      ? ((await trx("listings").where({ id }).first("returned_fields", "returned_snapshot", "commission_terms_version")) as {
          returned_fields: ReturnField[] | null;
          returned_snapshot: Record<string, string> | null;
          commission_terms_version: string | null;
        })
      : null;
    if (!resubmit) {
      // Per-user submission rate (the user row lock above serializes concurrent submits).
      const recent = await recentSubmissions(trx, user.id, now);
      if (recent.count >= perDay) {
        const freeAt = (recent.oldest?.getTime() ?? now.getTime()) + DAY_MS;
        throw new SubmissionError("submission_rate_limited", undefined, Math.max(1, Math.ceil((freeAt - now.getTime()) / 1000)));
      }
    }

    const view = await buildView(trx, row);
    const req = await getRequirements(trx, row.country_code);
    const missing = missingForSubmit(view, req);

    // Saved values must still be valid for the current category and settings.
    const fields = await getCountryAddressFields(trx, row.country_code);
    const typed = fields.filter((f) => f.kind === "text" || f.kind === "number");
    const addressCheck = buildAddressSchema(typed).safeParse(view.address);
    if (!addressCheck.success) for (const issue of addressCheck.error.issues) missing.push({ step: "location", field: `address.${String(issue.path[0] ?? "")}` });
    const schemes = await identifierSchemes(trx, fields);
    for (const [key, value] of Object.entries(view.identifiers)) {
      const scheme = schemes.get(key);
      try {
        if (scheme) normalizeIdentifier(scheme, value, row.property_type);
      } catch {
        missing.push({ step: "location", field: `identifiers.${key}` });
      }
    }
    if (view.location.point && !view.location.areaPath.length) missing.push({ step: "location", field: "point" });
    else if (view.location.point && !(await pinCountryMatches(trx, row.country_code, view.location.point))) missing.push({ step: "location", field: "point" });
    if (missing.length) throw new SubmissionError("incomplete", missing);

    let phone: { encrypted: string; hash: string };
    if (input.phone) {
      try {
        // Any country: the phone country picked in the form (the listing's market by default) reads a local number.
        phone = protectPhone(input.phone, input.phoneCountry ?? row.country_code, deps.phoneSecrets());
      } catch {
        throw new SubmissionError("phone_invalid");
      }
    } else if (userRow.phone_encrypted && userRow.phone_hash) {
      phone = { encrypted: userRow.phone_encrypted, hash: userRow.phone_hash };
    } else {
      throw new SubmissionError("phone_required");
    }

    // Returned for changes: every requested field must differ from when it was returned.
    if (moderation) {
      const current = fieldFingerprints(view, phone.hash);
      const unchanged = (moderation.returned_fields ?? []).filter((f) => moderation.returned_snapshot?.[f] === current[f]);
      if (unchanged.length) throw new SubmissionError("requested_unchanged", unchanged.map((f) => ({ step: RETURN_FIELDS[f], field: `returned.${f}` })));
    }

    // The rate shown before submission is stored with the accepted terms (SPEC §19). A resubmit keeps
    // the agreement it was submitted with unless the terms version changed since.
    const info = await getCountrySubmissionInfo(trx, row.country_code);
    if (!info) throw new SubmissionError("forbidden");
    const newTerms = !moderation || moderation.commission_terms_version !== input.termsVersion;
    const areaSlug = row.admin_area_id ? (await trx("admin_areas").where({ id: row.admin_area_id }).first("slug"))?.slug : undefined;
    // The organization is the lister (SPEC §3.1): a draft an agent submits belongs to their organization; an earlier
    // owner listing of someone who became an agent stays an owner listing (SPEC §3), and its owner pays.
    const organizationId = row.organization_id ?? (user.role === "agent" && row.status === "draft" ? await activeOrganizationId(trx, user.id) : null);
    const payer: CommissionPayerType = organizationId !== null ? "agent" : "owner";
    // One active lister per property (SPEC §40.1a): checked here first; the database constraints are the last line.
    const offer = (await trx("listings").where({ id }).first("property_id", "transaction_kind")) as { property_id: number; transaction_kind: string };
    await assertNoConflictingOffer(trx, { listingId: id, propertyId: offer.property_id, transactionKind: offer.transaction_kind, listerKey: listerKeyOf(organizationId, row.owner_id) });
    await updateListing(trx, row, {
        status: "pending",
        status_reason: null,
        returned_fields: null,
        returned_snapshot: null,
        // The review deadline counts from submission or resubmission (SPEC §4.2 B); the overdue job starts over.
        review_started_at: now,
        review_reminded_at: null,
        overdue_reassigned_at: null,
        owner_phone_encrypted: phone.encrypted,
        owner_phone_hash: phone.hash,
        commission_payer_type: payer,
        organization_id: organizationId,
        // Who is listing (operational only, SPEC §7): the lister's choice, else from their role.
        lister_type: row.lister_type ?? defaultListerType(user.role),
        ...(newTerms ? { commission_terms_version: input.termsVersion, commission_terms_accepted_at: now, commission_rate: listingCommissionRate(info) } : {}),
        slug: slugFor(row.property_type, row.listing_type, areaSlug),
      });
    // Every status change is recorded (SPEC §26), and the listing goes to a supervisor (§4.2).
    await recordStatusChange(trx, { entityType: "listing", entityId: id, from: row.status, to: "pending", actorUserId: user.id });
    if (resubmit) await recordAudit(trx, { actorUserId: user.id, action: "listing_resubmitted", entityType: "listing", entityId: id });
    // Assignment is a handler of `listing.submitted` in this transaction (kernel events.ts); a refused choice rolls the submit back.
    try {
      await emit(trx, "listing.submitted", { listingId: id, listerId: user.id, resubmit, chosenSupervisorId: input.supervisorId ?? null });
    } catch (error) {
      if (error instanceof DomainEventRejected && (error.code === "supervisor_unavailable" || error.code === "supervisor_change_used")) throw new SubmissionError(error.code);
      throw error;
    }
    // Staff-only risk flags (SPEC §31): checked on every submit, the listings sharing its parcel too.
    await refreshListingRisk(trx, id, { neighbours: true, today: todayIn(undefined, now) });
    // The match check (SPEC §40.1a): a match with another lister's property sets the listing aside for staff.
    await runMatchCheck(trx, id, { trigger: "submit", now });
    // Contact details in the text are flagged to the supervisor and audited: kinds and positions only (SPEC §8.1).
    const fitOut = (await trx("listing_finishes").where({ listing_id: id }).first(...INTAKE_TEXT_FIELDS)) as Record<(typeof INTAKE_TEXT_FIELDS)[number], string | null> | undefined;
    const findings = {
      ...contactFindings({ title_ar: row.title_ar, title_en: row.title_en, description_ar: row.description_ar, description_en: row.description_en }),
      ...(fitOut ? textContactFindings(fitOut) : {}),
    };
    if (Object.keys(findings).length) {
      await recordAudit(trx, { actorUserId: user.id, action: "contact_details_detected", entityType: "listing", entityId: id, after: findings });
    }
    // Price history is written from phase 1 on (SPEC §12); a resubmit adds a row only when the price changed.
    const priced = await trx("listings").where({ id }).first("price", "currency");
    const last = resubmit ? await trx("price_history").where({ listing_id: id }).orderBy("changed_at", "desc").first("price") : null;
    const samePrice = last && (last.price === null ? priced.price === null : priced.price !== null && Number(last.price) === Number(priced.price));
    if (!samePrice) {
      await trx("price_history").insert({ listing_id: id, property_id: row.property_id, price: priced.price, currency: priced.currency, changed_by: user.id, changed_at: now });
    }
  });
}
