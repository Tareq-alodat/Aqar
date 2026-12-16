import { Router, type Response } from "express";
import type { Knex } from "knex";
import { DEFAULT_LOCALE, idParamSchema, localeSchema } from "../../../../app/kernel/shared";
import { REPORT_ERROR_STATUS, reportQueueQuerySchema, reportResolveSchema } from "../../../../app/modules/listings/shared";
import { getStaffAccess, hashIp, requestMeta, type Actor } from "../../../kernel";
import { listingReportsEnabled } from "../reportsFlag";
import { listReports, ReportError, resolveReport } from "../services/reportService";

/**
 * The listing-reports part of /api/v1/backoffice (SPEC §9, §10): the queue of "Report a problem with this listing"
 * reports in the actor's scope, and handling or dismissing one (status history + audit). Mounted by the
 * composition root at `/backoffice` before the moderation router; it answers only `/reports` and passes every
 * other request on. Staff only, `private, no-store`, out of scope → 404. With the flag off nothing is registered.
 */

export interface ReportsBackofficeDeps {
  db: Knex;
  /** Key for the IP hash stored with audit entries. */
  ipHashSecret: Buffer;
  /** Flag `listing_reports`: a fixed value (tests), else read per request from the flags in memory. */
  enabled?: boolean;
}

export function reportsBackofficeRouter({ db, ipHashSecret, enabled }: ReportsBackofficeDeps): Router {
  const router = Router();

  router.use("/reports", async (_req, res, next) => {
    // Off: this router is skipped, as if the queue did not exist (flags change without a restart).
    if (!(enabled ?? listingReportsEnabled({ user: res.locals.session?.user }))) return void next("router");
    res.set("Cache-Control", "private, no-store");
    const user = res.locals.session?.user;
    if (!user) return void res.status(401).json({ error: "unauthenticated" });
    try {
      if ((await getStaffAccess(db, user)) !== "ok") return void res.status(403).json({ error: "forbidden" });
      next();
    } catch (error) {
      next(error);
    }
  });

  const actor = (res: Response): Actor => ({ id: res.locals.session!.user.id, role: res.locals.session!.user.role });

  router.get("/reports", async (req, res, next) => {
    try {
      const q = reportQueueQuerySchema.safeParse(req.query);
      const lang = localeSchema.default(DEFAULT_LOCALE).safeParse(req.query.lang);
      if (!q.success || !lang.success) return void res.status(400).json({ error: "invalid_input" });
      res.json(await listReports(db, actor(res), q.data, lang.data));
    } catch (error) {
      next(error);
    }
  });

  router.post("/reports/:id/resolve", async (req, res, next) => {
    try {
      const id = idParamSchema.safeParse(req.params.id);
      if (!id.success) return void res.status(404).json({ error: "not_found" });
      const body = reportResolveSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "invalid_input" });
      await resolveReport(db, actor(res), id.data, body.data, { ipHash: hashIp(requestMeta(req).ip, ipHashSecret) });
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof ReportError) return void res.status(REPORT_ERROR_STATUS[error.code]).json({ error: error.code });
      next(error);
    }
  });

  return router;
}
