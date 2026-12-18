import type { Knex } from "knex";
import { OPEN_LISTING_STATUSES, type ListingStatus } from "../../../../app/kernel/shared";
import type { RiskFlagDetails } from "../../../../app/modules/risk/shared";
import { countryMatchSettings, isFeatureEnabled, recordAudit, recordStatusChange } from "../../../kernel";
import { dismissedMatchIds, raiseDuplicateMatchFlag } from "../../risk";
import { ACTIVE_LISTING_STATUSES } from "./offerRules";

/**
 * The match check (SPEC §40.1a, OR-0c PR 6; flag `duplicate_match_check`): **one function** finds the properties a
 * listing's property may be, and every trigger point uses it. There is no nightly scan; it runs at the lister's or
 * staff's own action: at create (saving the location step), at submit, on every edit of location, type, area or
 * identifiers (lister or staff, published listings too) and at approval, single and bulk.
 *
 * **What matches, in this order:**
 * - **exact**, by identifier: the same parcel key / DLS identifier (`property_identifiers.value_normalized`, same
 *   country and scheme, §2.4);
 * - **exact**, by unit: the same building (`location_group_id`, §4.3), the same floor and the same apartment number;
 * - **approximate**: the same type and an area within the country's `match_size_tolerance_pct`, either in the same
 *   building or with true pins within the country's `match_distance_m`. Units with a known floor or apartment number
 *   that differs are never approximate matches (two flats of one layout on different floors are not one property).
 *
 * **Who sees what:** everything here is staff-only (true pins, identifiers, other listers). The lister is never shown
 * a match from this function except through the fixed neutral texts and the public card of a published match
 * (OR-0c PR 6b, built on {@link matchesForListing}). The other lister's listings count only while active
 * (`pending`, `returned`, `published`, `reserved`): drafts are not listings yet, and closed ones hold nothing.
 */

type Db = Knex | Knex.Transaction;

export type MatchKind = "exact" | "approximate";
export type MatchBasis = "identifier" | "unit" | "size";

/** One listing of a property that matches (staff-only). */
export interface PropertyMatch {
  listingId: number;
  propertyId: number;
  status: ListingStatus;
  kind: MatchKind;
  basis: MatchBasis;
  /** The same lister (organization, else member) as the listing checked (§40.1a `lister_key`). */
  sameLister: boolean;
}

/** The listing checked, as the match function sees it. */
export interface MatchSubject {
  listingId: number;
  propertyId: number;
  status: ListingStatus;
  countryCode: string;
  listerKey: string;
}

/** The statuses whose listing hold its property for another lister (§40.1a). */
const ACTIVE = new Set<string>(ACTIVE_LISTING_STATUSES);
/** Listings that are over: a property whose other-lister listings are all closed is free to relink (§40.1a "Creating"). */
export const CLOSED_LISTING_STATUSES = ["rejected", "sold", "rented", "archived"] as const satisfies readonly ListingStatus[];
const CLOSED = new Set<string>(CLOSED_LISTING_STATUSES);

/** Whether the match check is on for this country (flag `duplicate_match_check`, SPEC §32). */
export function matchCheckEnabled(countryCode: string): boolean {
  return isFeatureEnabled("duplicate_match_check", { country: countryCode.trim() });
}

const APT = (alias: string) => `nullif(lower(btrim(${alias}.address->>'apartment_number')), '')`;

/**
 * The match function: every listing of every other property that matches the listing's property, best match first
 * (exact by identifier, exact by unit, approximate), each property once with its best kind. Merged properties
 * (`merged_into_id`) have no listing and never match. Read-only, no scope: callers decide what anyone sees.
 */
export async function findPropertyMatches(db: Db, listingId: number): Promise<{ subject: MatchSubject | null; matches: PropertyMatch[] }> {
  const subject = (await db("listings as l")
    .join("properties as p", "p.id", "l.property_id")
    .where("l.id", listingId)
    .first("l.id", "l.property_id", "l.status", "l.lister_key", "p.country_code")) as
    | { id: number; property_id: number; status: ListingStatus; lister_key: string; country_code: string }
    | undefined;
  if (!subject) return { subject: null, matches: [] };
  const settings = await countryMatchSettings(db, subject.country_code);
  const rows = (
    await db.raw<{ rows: Array<{ property_id: number; kind: MatchKind; basis: MatchBasis; listing_id: number; status: ListingStatus; same_lister: boolean }> }>(
      `WITH s AS (
         SELECT p.id, p.country_code, p.property_type, p.area_sqm, p.point, p.location_group_id, p.floor_number, ${APT("p")} AS apt,
                ?::numeric AS tol, ?::float8 AS dist
           FROM properties p
          WHERE p.id = ?
       ),
       exact_identifier AS (
         SELECT DISTINCT j.property_id FROM property_identifiers i
           JOIN property_identifiers j ON j.country_code = i.country_code AND j.scheme = i.scheme
            AND j.value_normalized = i.value_normalized AND j.property_id <> i.property_id AND NOT j.needs_dls_numbers
          WHERE i.property_id = (SELECT id FROM s) AND NOT i.needs_dls_numbers
       ),
       exact_unit AS (
         SELECT q.id AS property_id FROM properties q, s
          WHERE s.location_group_id IS NOT NULL AND q.location_group_id = s.location_group_id AND q.id <> s.id
            AND s.floor_number IS NOT NULL AND q.floor_number = s.floor_number
            AND s.apt IS NOT NULL AND ${APT("q")} = s.apt
       ),
       approximate AS (
         SELECT q.id AS property_id FROM properties q, s
          WHERE q.id <> s.id AND q.country_code = s.country_code AND q.property_type = s.property_type
            AND s.area_sqm IS NOT NULL AND q.area_sqm IS NOT NULL
            AND abs(q.area_sqm - s.area_sqm) * 100 <= s.tol * s.area_sqm
            AND ((s.location_group_id IS NOT NULL AND q.location_group_id = s.location_group_id)
                 OR (s.point IS NOT NULL AND q.point IS NOT NULL AND ST_DWithin(q.point, s.point, s.dist)))
            AND NOT (s.floor_number IS NOT NULL AND q.floor_number IS NOT NULL AND q.floor_number <> s.floor_number)
            AND NOT (s.apt IS NOT NULL AND ${APT("q")} IS NOT NULL AND ${APT("q")} <> s.apt)
       ),
       found AS (
         SELECT property_id, 'exact' AS kind, 'identifier' AS basis, 1 AS rank FROM exact_identifier
         UNION ALL SELECT property_id, 'exact', 'unit', 2 FROM exact_unit
         UNION ALL SELECT property_id, 'approximate', 'size', 3 FROM approximate
       ),
       best AS (SELECT DISTINCT ON (property_id) property_id, kind, basis, rank FROM found ORDER BY property_id, rank)
       SELECT b.property_id, b.kind, b.basis, l.id AS listing_id, l.status, (l.lister_key = ?) AS same_lister
         FROM best b
         JOIN properties q ON q.id = b.property_id AND q.merged_into_id IS NULL
         JOIN listings l ON l.property_id = b.property_id
        ORDER BY b.rank, b.property_id, l.id`,
      [settings.sizeTolerancePct, settings.distanceM, subject.property_id, subject.lister_key],
    )
  ).rows;
  return {
    subject: { listingId: subject.id, propertyId: subject.property_id, status: subject.status, countryCode: subject.country_code.trim(), listerKey: subject.lister_key },
    matches: rows.map((r) => ({ listingId: r.listing_id, propertyId: r.property_id, status: r.status, kind: r.kind, basis: r.basis, sameLister: r.same_lister })),
  };
}

/** Another lister's active listings among the matches: what sets a listing aside (§40.1a). */
export function otherListerMatches(matches: PropertyMatch[], dismissed: ReadonlySet<number> = new Set()): PropertyMatch[] {
  return matches.filter((m) => !m.sameLister && ACTIVE.has(m.status) && !dismissed.has(m.listingId));
}

/**
 * Where a new listing should live after its location step (§40.1a "Creating"), from its exact matches only:
 * - another lister has an active listing on an exact match → `null` (not linked; the check sets it aside);
 * - the same lister's property → that property (`same_lister`: linked silently, its data prefills the wizard);
 * - a property whose listings are all another lister's and all closed → that property (`closed_other`: linked, but
 *   nothing of the earlier lister's is shown or kept);
 * - another lister has only a draft on it → `null` (two listers never edit one property row; the submit decides).
 */
export function linkTargetFor(matches: PropertyMatch[]): { propertyId: number; reason: "same_lister" | "closed_other" } | null {
  const exact = new Map<number, PropertyMatch[]>();
  for (const m of matches) if (m.kind === "exact") exact.set(m.propertyId, [...(exact.get(m.propertyId) ?? []), m]);
  const listings = [...exact.values()];
  if (listings.some((ls) => ls.some((m) => !m.sameLister && ACTIVE.has(m.status)))) return null;
  const own = listings.find((ls) => ls.some((m) => m.sameLister) && ls.every((m) => m.sameLister || CLOSED.has(m.status)));
  if (own) return { propertyId: own[0]!.propertyId, reason: "same_lister" };
  const closed = listings.find((ls) => ls.every((m) => !m.sameLister && CLOSED.has(m.status)));
  if (closed) return { propertyId: closed[0]!.propertyId, reason: "closed_other" };
  return null;
}

/** The flag's figures: the best match and every matched listing (ids are staff-only; never text or personal data). */
export function matchFlagDetails(others: PropertyMatch[]): RiskFlagDetails {
  const first = others[0]!;
  return {
    kind: first.kind,
    basis: first.basis,
    matchedListingId: first.listingId,
    matchedListingIds: others
      .slice(0, 20)
      .map((m) => m.listingId)
      .join(","),
    matches: others.length,
  };
}

export type MatchTrigger = "create" | "submit" | "edit" | "staff_edit" | "approval";

export interface MatchCheckResult {
  /** Whether the check ran (flag on, listing open or a draft). */
  ran: boolean;
  /** Another lister's active listings that match, best first (staff-only). */
  others: PropertyMatch[];
  /** A published listing edited into a match went back to `pending`. */
  pulledBack: boolean;
}

/** Statuses the check runs on: drafts (create), the open ones except `reserved`, which nobody edits. */
const CHECKED = new Set<string>(["draft", ...OPEN_LISTING_STATUSES.filter((s) => s !== "reserved")]);

/**
 * Runs the match check for one listing in the caller's transaction (SPEC §40.1a). On a match with another lister's
 * property it raises (or updates) the listing's open `duplicate_match` flag; a **published** listing goes back to
 * `pending` at once (system actor, reason `duplicate_match`, off the public map in the same request). Matches staff
 * decided are a different property are left out. The flag is never resolved here, even when nothing matches any more.
 */
export async function runMatchCheck(trx: Knex.Transaction, listingId: number, opts: { trigger: MatchTrigger; now?: Date }): Promise<MatchCheckResult> {
  const none: MatchCheckResult = { ran: false, others: [], pulledBack: false };
  const { subject, matches } = await findPropertyMatches(trx, listingId);
  if (!subject || !CHECKED.has(subject.status) || !matchCheckEnabled(subject.countryCode)) return none;
  const others = otherListerMatches(matches, await dismissedMatchIds(trx, listingId));
  if (!others.length) return { ...none, ran: true };
  await raiseDuplicateMatchFlag(trx, { listingId, propertyId: subject.propertyId }, matchFlagDetails(others));
  let pulledBack = false;
  if (subject.status === "published") {
    const now = opts.now ?? new Date();
    const updated = await trx("listings").where({ id: listingId, status: "published" }).update({ status: "pending", review_started_at: now, review_reminded_at: null, overdue_reassigned_at: null });
    if (updated) {
      pulledBack = true;
      await recordStatusChange(trx, { entityType: "listing", entityId: listingId, from: "published", to: "pending", actorUserId: null, reason: "duplicate_match" });
      await recordAudit(trx, {
        actorUserId: null,
        action: "listing_set_aside_for_match",
        entityType: "listing",
        entityId: listingId,
        before: { status: "published" },
        after: { status: "pending", trigger: opts.trigger },
        reason: "duplicate_match",
      });
    }
  }
  return { ran: true, others, pulledBack };
}
