import type { Knex } from "knex";
import { OPEN_LISTING_STATUSES, type ListingStatus, type ListingType } from "../../../../app/kernel/shared";
import { needsRenewalConfirmation, todayIn } from "../../../../app/modules/organizations/shared";
import { typeConfig, type PropertyType } from "../../../../app/modules/listings/shared";
import type { RiskFlagDetails } from "../../../../app/modules/risk/shared";
import { findAdminAreaForPoint } from "../../geo";
import { organizationLicense } from "../../organizations";
import { syncAutoFlags, type DesiredFlag } from "../../risk";
import { identifierFacts, type IdentifierFacts } from "./dlsService";
import { matchCheckEnabled } from "./matchService";

/**
 * The listing's auto risk checks (SPEC §31.2, milestone 7e-risk), computed from the facts this module owns (the
 * listing, its identifiers and DLS checks) plus the pin → area lookup (geo) and the agent's office licence
 * (organizations). The rules are the ones of 7b–7d, unchanged; the new one is the price below the DLS
 * administrative value. The risk module stores the result (`syncAutoFlags`).
 *
 * Re-checked on submit, on every edit (lister or staff), on a DLS check, before an approval and by the 15-minute
 * job (licences go into grace with time). Drafts and closed listings are not checked. Staff only: nothing here is
 * ever shown to the lister (SPEC §31.4).
 */

type Db = Knex | Knex.Transaction;

/** Listings whose flags are kept current: drafts get theirs on submit; closed listings keep what they had. */
const CHECKED_STATUSES: readonly ListingStatus[] = OPEN_LISTING_STATUSES;

interface ListingFacts {
  id: number;
  property_id: number;
  status: ListingStatus;
  owner_id: number;
  organization_id: number | null;
  country_code: string;
  property_type: PropertyType;
  listing_type: ListingType;
  price: string | null;
  currency: string;
  px: number | null;
  py: number | null;
}

const round = (v: number, digits: number) => Number(v.toFixed(digits));

/** The latest DLS check of any of the listing's identifiers (still matching its value). */
function latestCheck(identifiers: IdentifierFacts[]): NonNullable<IdentifierFacts["dls"]> & { identifierId: number } {
  let best: (NonNullable<IdentifierFacts["dls"]> & { identifierId: number }) | null = null;
  for (const i of identifiers) {
    if (!i.dls) continue;
    if (!best || i.dls.checkedAt > best.checkedAt || (i.dls.checkedAt === best.checkedAt && i.dls.checkId > best.checkId)) best = { ...i.dls, identifierId: i.id };
  }
  return best!;
}

/** The pure part: the flags that hold for these facts. */
export function riskFlagsFor(
  listing: Pick<ListingFacts, "property_type" | "listing_type" | "price" | "currency">,
  facts: {
    location: { areaId: number | null; distanceM: number | null } | null;
    identifiers: IdentifierFacts[];
    licence: { state: string; expiresOn: string | null; graceUntil: string | null } | null;
    /** The match check is on (flag `duplicate_match_check`): its `duplicate_match` flag replaces `duplicate_identifier` (SPEC §31.2). */
    matchCheck?: boolean;
  },
): DesiredFlag[] {
  const out: DesiredFlag[] = [];
  const add = (type: DesiredFlag["type"], details: RiskFlagDetails) => out.push({ type, details });

  // The pin fell outside every boundary; the nearest area was used (SPEC §2.2).
  if (facts.location) add("location_review", { areaId: facts.location.areaId, distanceM: facts.location.distanceM });

  // DLS checks (SPEC §2.4): the identifier with the largest difference stands for the listing.
  const area = facts.identifiers.filter((i) => i.dls?.area?.warning).sort((a, b) => b.dls!.area!.diffPct - a.dls!.area!.diffPct)[0];
  if (area) {
    add("dls_area_mismatch", {
      identifierId: area.id,
      listingAreaSqm: area.dls!.area!.listing,
      dlsAreaSqm: area.dls!.area!.dls,
      diffPct: area.dls!.area!.diffPct,
      tolerancePct: area.areaTolerancePct,
    });
  }
  const pin = facts.identifiers.filter((i) => i.dls?.pin?.warning).sort((a, b) => b.dls!.pin!.distanceM - a.dls!.pin!.distanceM)[0];
  if (pin) add("dls_pin_distance", { identifierId: pin.id, distanceM: pin.dls!.pin!.distanceM, maxDistanceM: pin.pinDistanceM });

  // Another listing (not a draft) with the same parcel key; the same building is a hint (SPEC §2.4).
  const duplicates = new Set(facts.identifiers.flatMap((i) => i.duplicateIds));
  if (duplicates.size && !facts.matchCheck) add("duplicate_identifier", { listings: duplicates.size });
  const sameBuilding = new Set(facts.identifiers.flatMap((i) => i.sameBuildingIds).filter((id) => !duplicates.has(id)));
  if (sameBuilding.size) add("same_building", { listings: sameBuilding.size });

  // The agent's office licence is in its grace period or past it (SPEC §3).
  if (facts.licence) add("licence_grace", { state: facts.licence.state, expiresOn: facts.licence.expiresOn, graceUntil: facts.licence.graceUntil });

  // A sale's asking price below the DLS administrative value: land and types on their own plot only (a unit's parcel value is shared).
  const ownPlot = listing.property_type === "land" || typeConfig(listing.property_type).ownPlot;
  if (listing.listing_type === "sale" && ownPlot && listing.price !== null && facts.identifiers.some((i) => i.dls)) {
    const check = latestCheck(facts.identifiers);
    const price = Number(listing.price);
    const adminValue = round(check.adminPricePerSqm * check.dlsAreaSqm, 3);
    if (check.currency === listing.currency.trim() && adminValue > 0 && price < adminValue) {
      add("price_below_admin_value", {
        identifierId: check.identifierId,
        askingPrice: price,
        adminValue,
        adminPricePerSqm: check.adminPricePerSqm,
        dlsAreaSqm: check.dlsAreaSqm,
        shortfallPct: round(((adminValue - price) / adminValue) * 100, 1),
        currency: check.currency,
      });
    }
  }
  return out;
}

async function listingFacts(db: Db, id: number, lock: "wait" | "skip" | null): Promise<ListingFacts | undefined> {
  // The offer from the listing, the asset (type, place) from its property (OR-0b, SPEC §40.1a). Locks both rows.
  const q = db("listings as l")
    .join("properties as p", "p.id", "l.property_id")
    .where("l.id", id)
    .first(
      "l.id",
      "l.property_id",
      "l.status",
      "l.owner_id",
      "l.organization_id",
      "p.country_code",
      "p.property_type",
      "l.listing_type",
      "l.price",
      "l.currency",
      db.raw("ST_X(p.point::geometry) AS px"),
      db.raw("ST_Y(p.point::geometry) AS py"),
    );
  if (lock) q.forUpdate();
  if (lock === "skip") q.skipLocked();
  return (await q) as ListingFacts | undefined;
}

/**
 * Re-checks one listing's auto flags in the caller's transaction (locking the listing's row). With `neighbours`, the
 * listings that share one of its identifiers (same parcel or building) are re-checked too, so a new duplicate is
 * flagged on both sides; a neighbour another transaction holds is left to its own next re-check.
 */
export async function refreshListingRisk(trx: Knex.Transaction, id: number, opts: { neighbours?: boolean; today?: string; skipLocked?: boolean } = {}): Promise<void> {
  const listing = await listingFacts(trx, id, opts.skipLocked ? "skip" : "wait");
  if (!listing || !CHECKED_STATUSES.includes(listing.status)) return;
  const country = listing.country_code.trim();
  let location: { areaId: number | null; distanceM: number | null } | null = null;
  if (listing.px !== null && listing.py !== null) {
    // Outside every boundary: the nearest area was used, or none is near (only possible for data that bypassed the wizard).
    const match = await findAdminAreaForPoint(trx, country, { lng: Number(listing.px), lat: Number(listing.py) });
    if (!match || match.needsLocationReview) location = { areaId: match?.areaId ?? null, distanceM: match?.distanceM ?? null };
  }
  const identifiers = await identifierFacts(trx, id);
  // The licence of the lister organization (SPEC §3.1); private owners have none.
  const license = listing.organization_id !== null ? await organizationLicense(trx, listing.organization_id, opts.today ?? todayIn()) : null;
  const licence = license && needsRenewalConfirmation(license.status) ? license.status : null;
  await syncAutoFlags(trx, { listingId: id, propertyId: listing.property_id }, riskFlagsFor(listing, { location, identifiers, licence, matchCheck: matchCheckEnabled(country) }));

  if (opts.neighbours) {
    const others = [...new Set(identifiers.flatMap((i) => i.others.map((o) => o.id)))].sort((a, b) => a - b);
    for (const other of others) await refreshListingRisk(trx, other, { today: opts.today, skipLocked: true });
  }
}

/** The 15-minute job's step (inside its transaction): re-checks every pending listing, e.g. a licence that went into grace. */
export async function refreshPendingListingRisk(trx: Knex.Transaction, today = todayIn()): Promise<number> {
  const ids = (await trx("listings").where({ status: "pending" }).orderBy("id").pluck("id")) as number[];
  for (const id of ids) await refreshListingRisk(trx, id, { today, skipLocked: true });
  return ids.length;
}
