import { z } from "zod";

/**
 * UI-3 listing-page additions that cross the wire (SPEC §10, §4.4): floor plans and "Report a problem with this
 * listing". Shared by the API, the page and the back-office queue.
 */

/** Floor plans per listing (SPEC §4.4): not counted in the 20-photo limit, never the cover. */
export const MAX_FLOOR_PLANS = 3;
export const IMAGE_KINDS = ["photo", "floor_plan"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];
/** `?kind=` on the upload endpoint; photos by default. */
export const imageKindQuerySchema = z.object({ kind: z.enum(IMAGE_KINDS).default("photo") });

export const REPORT_REASONS = ["wrong_price", "wrong_details", "not_available", "wrong_location", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_STATUSES = ["open", "handled", "dismissed"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
/** Longest note on a report and on its handling (characters). */
export const REPORT_NOTE_MAX = 500;

const note = z
  .string()
  .trim()
  .max(REPORT_NOTE_MAX)
  .optional()
  .transform((v) => (v ? v : null));

/** POST /api/v1/listings/:id/reports */
export const listingReportSchema = z.object({ reason: z.enum(REPORT_REASONS), note });
export type ListingReportInput = z.input<typeof listingReportSchema>;

/** Reports per page of the back-office queue. */
export const REPORT_PAGE_SIZE = 20;

/** GET /api/v1/backoffice/reports */
export const reportQueueQuerySchema = z.object({
  status: z.enum(REPORT_STATUSES).default("open"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

/** POST /api/v1/backoffice/reports/:id/resolve */
export const reportResolveSchema = z.object({ outcome: z.enum(["handled", "dismissed"]), note });

export const REPORT_ERROR_STATUS = {
  not_found: 404,
  already_reported: 409,
  already_resolved: 409,
  own_listing: 403,
} as const;
export type ReportErrorCode = keyof typeof REPORT_ERROR_STATUS;

/** One row of the supervisor's report queue (staff only; never the reporter's identity). */
export interface ReportQueueItem {
  id: number;
  listingId: number;
  listingTitle: string;
  listingStatus: string;
  reason: ReportReason;
  /** Masked like listing text (SPEC §8.1). */
  note: string | null;
  /** Only whether the reporter was signed in; never who. */
  reporterKind: "user" | "visitor";
  status: ReportStatus;
  handledNote: string | null;
  handledAt: string | null;
  createdAt: string;
}
