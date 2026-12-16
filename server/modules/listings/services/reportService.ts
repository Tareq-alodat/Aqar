import type { Knex } from "knex";
import type { ListingStatus } from "../../../../app/kernel/shared";
import { maskContacts, REPORT_PAGE_SIZE, type ReportErrorCode, type ReportQueueItem, type ReportReason, type ReportStatus } from "../../../../app/modules/listings/shared";
import { allQueries, isCountryActive, notify, recordAudit, recordStatusChange, type Actor } from "../../../kernel";
import { isOwnListing, whereListingInScope } from "./listingScope";

/**
 * "Report a problem with this listing" (SPEC §10, flag `listing_reports`): anyone may report a published or
 * reserved listing; visitors are limited by IP (the route's limiter) and everyone to one report per listing per
 * day (signed-in users by account, visitors by IP hash). A report **never changes the listing**: it notifies the
 * assigned supervisor and waits in the back-office queue, where staff in scope handle or dismiss it (status
 * history + audit, in one transaction). The reporter is never shown to the lister, nor to staff beyond "signed in"
 * or "visitor".
 */

type Db = Knex | Knex.Transaction;

export class ReportError extends Error {
  constructor(readonly code: ReportErrorCode) {
    super(code);
  }
}

/** Statuses that take reports: the listing is on the market. */
const REPORTABLE: readonly ListingStatus[] = ["published", "reserved"];
/** "One report per user per listing per day": a rolling 24 h window. */
const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface NewReport {
  propertyId: number;
  reason: ReportReason;
  note: string | null;
  reporterUserId: number | null;
  reporterIpHash: string;
  now?: Date;
}

export async function createReport(db: Knex, input: NewReport): Promise<{ id: number }> {
  const now = input.now ?? new Date();
  return db.transaction(async (trx) => {
    const listing = await trx("listings as l")
      .join("properties as p", "p.id", "l.property_id")
      .where("l.id", input.propertyId)
      .first("l.id", "l.property_id", "l.status", "p.country_code", "l.assigned_supervisor_id", "l.title_ar", "l.title_en");
    if (!listing || !REPORTABLE.includes(listing.status) || !(await isCountryActive(trx, String(listing.country_code).trim()))) {
      throw new ReportError("not_found");
    }
    // Serialize reports on one listing, so two quick submissions cannot both pass the once-a-day check.
    await trx.raw("SELECT pg_advisory_xact_lock(hashtext('listing_report'), ?)", [input.propertyId]);
    const since = new Date(now.getTime() - REPORT_WINDOW_MS);
    const recent = await trx("listing_reports")
      .where({ listing_id: input.propertyId })
      .where("created_at", ">", since)
      .where((q) => {
        if (input.reporterUserId !== null) q.where({ reporter_user_id: input.reporterUserId });
        else q.where({ reporter_ip_hash: input.reporterIpHash }).whereNull("reporter_user_id");
      })
      .first("id");
    if (recent) throw new ReportError("already_reported");

    const [row] = await trx("listing_reports")
      .insert({
        listing_id: input.propertyId,
        property_id: listing.property_id as number,
        reason: input.reason,
        note: input.note,
        reporter_user_id: input.reporterUserId,
        reporter_ip_hash: input.reporterIpHash,
        created_at: now,
      })
      .returning(["id"]);
    // The assigned supervisor hears of it (display values only: the listing and the reason, never the reporter).
    if (listing.assigned_supervisor_id) {
      await notify(trx, listing.assigned_supervisor_id as number, "listing_report", { type: "listing", id: input.propertyId }, {
        listingId: input.propertyId,
        titleAr: listing.title_ar as string | null,
        titleEn: listing.title_en as string | null,
        reportReason: input.reason,
      });
    }
    return { id: Number(row.id) };
  });
}

interface QueueRow {
  id: string;
  listing_id: number;
  title_ar: string | null;
  title_en: string | null;
  listing_status: string;
  reason: ReportReason;
  note: string | null;
  reporter_user_id: number | null;
  status: ReportStatus;
  handled_note: string | null;
  handled_at: Date | null;
  created_at: Date;
}

/** The report queue of `actor` (staff): only listings in scope, newest first; counts per status for the tabs. */
export async function listReports(
  db: Knex,
  actor: Actor,
  query: { status: ReportStatus; page: number },
  locale: "ar" | "en",
): Promise<{ items: ReportQueueItem[]; total: number; counts: Record<ReportStatus, number> }> {
  const base = () => whereListingInScope(db("listing_reports as r").join("listings as l", "l.id", "r.listing_id").join("properties as p", "p.id", "l.property_id"), actor);
  const [rows, countRows] = await allQueries(db, [
    () =>
      base()
        .where("r.status", query.status)
        .orderBy([{ column: "r.created_at", order: query.status === "open" ? "asc" : "desc" }, { column: "r.id", order: "asc" }])
        .limit(REPORT_PAGE_SIZE)
        .offset((query.page - 1) * REPORT_PAGE_SIZE)
        .select(
          "r.id",
          "r.listing_id",
          "l.title_ar",
          "l.title_en",
          "l.status as listing_status",
          "r.reason",
          "r.note",
          "r.reporter_user_id",
          "r.status",
          "r.handled_note",
          "r.handled_at",
          "r.created_at",
        ),
    () => base().groupBy("r.status").select("r.status").count({ n: "*" }),
  ] as const);
  const counts: Record<ReportStatus, number> = { open: 0, handled: 0, dismissed: 0 };
  for (const c of countRows as Array<{ status: ReportStatus; n: string | number }>) counts[c.status] = Number(c.n);
  const pick = (ar: string | null, en: string | null) => (locale === "ar" ? (ar ?? en) : (en ?? ar)) ?? "";
  return {
    total: counts[query.status],
    counts,
    items: (rows as QueueRow[]).map((r) => ({
      id: Number(r.id),
      listingId: r.listing_id,
      listingTitle: maskContacts(pick(r.title_ar, r.title_en)),
      listingStatus: r.listing_status,
      reason: r.reason,
      // Free text from the public: masked like listing text where staff see it (SPEC §8.1).
      note: r.note === null ? null : maskContacts(r.note),
      reporterKind: r.reporter_user_id === null ? "visitor" : "user",
      status: r.status,
      handledNote: r.handled_note,
      handledAt: r.handled_at ? r.handled_at.toISOString() : null,
      createdAt: r.created_at.toISOString(),
    })),
  };
}

/** Open reports in `actor`'s scope (the back-office home and navigation count). */
export async function openReportCount(db: Db, actor: Actor): Promise<number> {
  const r = await whereListingInScope(db("listing_reports as r").join("listings as l", "l.id", "r.listing_id").join("properties as p", "p.id", "l.property_id"), actor)
    .where("r.status", "open")
    .count({ n: "*" })
    .first();
  return Number(r?.n ?? 0);
}

/**
 * Handles or dismisses an open report (staff in scope, never on their own listing). The listing itself is not
 * touched: a fix goes through the usual staff edit or return-for-changes flow. Out of scope → not found.
 */
export async function resolveReport(
  db: Knex,
  actor: Actor,
  id: number,
  input: { outcome: "handled" | "dismissed"; note: string | null },
  ctx: { ipHash: string | null },
): Promise<void> {
  await db.transaction(async (trx) => {
    const report = await whereListingInScope(trx("listing_reports as r").join("listings as l", "l.id", "r.listing_id").join("properties as p", "p.id", "l.property_id"), actor)
      .where("r.id", id)
      .forUpdate()
      .first("r.id", "r.status", "r.reason", "r.listing_id", "l.owner_id");
    if (!report) throw new ReportError("not_found");
    if (isOwnListing(actor, { ownerId: report.owner_id as number })) throw new ReportError("own_listing");
    if (report.status !== "open") throw new ReportError("already_resolved");
    await trx("listing_reports").where({ id }).update({ status: input.outcome, handled_by: actor.id, handled_at: trx.fn.now(), handled_note: input.note });
    await recordStatusChange(trx, { entityType: "listing_report", entityId: id, from: "open", to: input.outcome, actorUserId: actor.id, reason: input.note });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: input.outcome === "handled" ? "listing_report_handled" : "listing_report_dismissed",
      entityType: "listing_report",
      entityId: id,
      before: { status: "open" },
      after: { status: input.outcome, listing_id: report.listing_id as number, report_reason: report.reason as string },
      reason: input.note,
      ipHash: ctx.ipHash,
    });
  });
}
