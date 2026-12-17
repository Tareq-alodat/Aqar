import { parseCookie } from "cookie";
import { Router, type RequestHandler, type Response } from "express";
import type { Knex } from "knex";
import { z } from "zod";
import { DEFAULT_LOCALE } from "../../../../app/kernel/shared";
import { localeSchema } from "../../../../app/kernel/shared";
import { hashIp, isCountryActive, requestMeta } from "../../../kernel";
import { listingReportSchema, REPORT_ERROR_STATUS } from "../../../../app/modules/listings/shared";
import { listingReportsEnabled } from "../reportsFlag";
import { createReport, ReportError } from "../services/reportService";
import { rateLimit } from "../../../kernel";
import { requireAuth } from "../../../kernel";
import { BuildingQueryError, buildingUnits, getListingDetail, saveListing, similarListings, unsaveListing, type Viewer } from "../services/listingService";
import type { Limiters } from "../../../kernel";
import { recordView, VISITOR_COOKIE, visitorHash, type ViewConfig } from "../services/viewService";

export interface ListingApiDeps {
  db: Knex;
  views: ViewConfig;
  limiters?: Limiters;
  /** "Report a problem with this listing" (flag `listing_reports`): a fixed value (tests), else read per request. */
  reportsEnabled?: boolean;
}

const idParam = z.coerce.number().int().positive().max(2_147_483_647);
const groupParam = z.uuid();
const langQuery = localeSchema.default(DEFAULT_LOCALE);

const viewerOf = (res: Response): Viewer | null => {
  const s = res.locals.session;
  return s ? { userId: s.user.id, role: s.user.role } : null;
};

/** Owner/admin previews of non-public listings: never cached or indexed. */
function markPreview(res: Response) {
  res.set("Cache-Control", "private, no-store");
  res.set("X-Robots-Tag", "noindex");
}

/**
 * Listing detail API (SPEC §10):
 * GET /listings/:id, GET /listings/:id/similar, POST /listings/:id/view,
 * PUT|DELETE /listings/:id/save, POST /listings/:id/reports (flag `listing_reports`); and the units of a building (SPEC §4.3, §5.4): GET /map/groups/:groupId.
 */
export function listingRouter({ db, views, limiters, reportsEnabled }: ListingApiDeps): Router {
  const router = Router();

  // The matching published units of one building, with the map's filters (same rate-limit bucket as /map/points).
  const pointsLimit = limiters ? [rateLimit(limiters.mapPoints)] : [];
  router.get("/map/groups/:groupId", ...pointsLimit, async (req, res, next) => {
    try {
      const groupId = groupParam.safeParse(req.params.groupId);
      const lang = langQuery.safeParse(req.query.lang);
      if (!groupId.success) return void res.status(404).json({ error: "not_found" });
      if (!lang.success) return void res.status(400).json({ error: "invalid_input", fields: ["lang"] });
      const view = await buildingUnits(db, groupId.data, req.query as Record<string, unknown>, lang.data);
      // Unknown building, no published unit, or a country that is not active: nothing public.
      const country = view && (await db("listings as l").join("properties as p", "p.id", "l.property_id").where({ "p.location_group_id": groupId.data, "l.status": "published" }).first("p.country_code"));
      if (!view || !country || !(await isCountryActive(db, country.country_code as string))) return void res.status(404).json({ error: "not_found" });
      res.json(view);
    } catch (error) {
      if (error instanceof BuildingQueryError) return void res.status(400).json({ error: "invalid_input", fields: error.fields });
      next(error);
    }
  });

  router.get("/listings/:id", async (req, res, next) => {
    try {
      const id = idParam.safeParse(req.params.id);
      const lang = langQuery.safeParse(req.query.lang);
      if (!id.success || !lang.success) return void res.status(400).json({ error: "invalid_input" });
      const result = await getListingDetail(db, id.data, viewerOf(res), lang.data);
      if (!result) return void res.status(404).json({ error: "not_found" });
      if (result.access === "preview") markPreview(res);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/listings/:id/similar", async (req, res, next) => {
    try {
      const id = idParam.safeParse(req.params.id);
      const lang = langQuery.safeParse(req.query.lang);
      if (!id.success || !lang.success) return void res.status(400).json({ error: "invalid_input" });
      // Same visibility as the listing itself: no similar listings for a listing the viewer cannot see.
      const detail = await getListingDetail(db, id.data, viewerOf(res), lang.data);
      if (!detail) return void res.status(404).json({ error: "not_found" });
      if (detail.access === "preview") markPreview(res);
      res.json({ items: await similarListings(db, id.data, lang.data) });
    } catch (error) {
      next(error);
    }
  });

  // Sent by the page after it loads. Always 204 (unless rate-limited), so it reveals nothing.
  const viewLimit = limiters ? [rateLimit(limiters.views)] : [];
  router.post("/listings/:id/view", ...viewLimit, async (req, res, next) => {
    try {
      const id = idParam.safeParse(req.params.id);
      if (!id.success) return void res.status(400).json({ error: "invalid_input" });
      const cookieId = req.headers.cookie ? parseCookie(req.headers.cookie)[VISITOR_COOKIE] : undefined;
      await recordView(db, {
        propertyId: id.data,
        visitorHash: visitorHash({ cookieId, ip: requestMeta(req).ip }, views.secret),
        viewer: viewerOf(res),
      });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.put("/listings/:id/save", requireAuth, async (req, res, next) => {
    try {
      const id = idParam.safeParse(req.params.id);
      if (!id.success) return void res.status(400).json({ error: "invalid_input" });
      const ok = await saveListing(db, res.locals.session!.user.id, id.data);
      if (!ok) return void res.status(404).json({ error: "not_found" });
      res.json({ saved: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/listings/:id/save", requireAuth, async (req, res, next) => {
    try {
      const id = idParam.safeParse(req.params.id);
      if (!id.success) return void res.status(400).json({ error: "invalid_input" });
      await unsaveListing(db, res.locals.session!.user.id, id.data);
      res.json({ saved: false });
    } catch (error) {
      next(error);
    }
  });

  // "Report a problem with this listing" (SPEC §10): with the flag off the route does not exist (404), checked per
  // request before the rate limit (flags change without a restart).
  const reportsOn: RequestHandler = (_req, res, next) => ((reportsEnabled ?? listingReportsEnabled({ user: res.locals.session?.user })) ? next() : next("route"));
  {
    const reportLimit = limiters ? [rateLimit(limiters.reports)] : [];
    router.post("/listings/:id/reports", reportsOn, ...reportLimit, async (req, res, next) => {
      try {
        const id = idParam.safeParse(req.params.id);
        if (!id.success) return void res.status(404).json({ error: "not_found" });
        const body = listingReportSchema.safeParse(req.body);
        if (!body.success) return void res.status(400).json({ error: "invalid_input", fields: [...new Set(body.error.issues.map((i) => String(i.path[0])))] });
        await createReport(db, {
          propertyId: id.data,
          reason: body.data.reason,
          note: body.data.note,
          reporterUserId: res.locals.session?.user.id ?? null,
          reporterIpHash: hashIp(requestMeta(req).ip, views.secret),
        });
        res.status(201).json({ ok: true });
      } catch (error) {
        if (error instanceof ReportError) return void res.status(REPORT_ERROR_STATUS[error.code]).json({ error: error.code });
        next(error);
      }
    });
  }

  return router;
}
