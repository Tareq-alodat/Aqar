import { Router, type Request, type Response } from "express";
import type { Knex } from "knex";
import { z } from "zod";
import { importStatsCsv, registeredSources, validateStatsCsv } from "./importService";
import { approveStat, listSources, listStats, OfficialStatsError, rejectStat, retireStat, statusCounts } from "./reviewService";

/**
 * /api/v1/backoffice/official-stats (SPEC §40.15): the super_admin's upload, approval and source-health screen.
 * Staff-only and super_admin-only, always `private, no-store`. Nothing here is public.
 */
export interface OfficialStatsApiDeps { db: Knex }

const querySchema = z.object({ status: z.enum(["pending", "active", "superseded", "rejected", "retired"]).default("pending"), page: z.coerce.number().int().min(1).max(100_000).default(1) });
const importSchema = z.object({ csv: z.string().min(1).max(900_000), dryRun: z.boolean().optional() });
const rejectSchema = z.object({ reason: z.string().trim().min(1).max(500) });
const idSchema = z.object({ id: z.coerce.number().int().positive() });

const ERROR_STATUS: Record<OfficialStatsError["code"], number> = { not_found: 404, not_pending: 409, not_active: 409, reason_required: 400 };

export function officialStatsRouter(deps: OfficialStatsApiDeps): Router {
  const router = Router();
  const { db } = deps;

  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const user = res.locals.session?.user;
    if (!user) return void res.status(401).json({ error: "unauthenticated" });
    if (user.role !== "super_admin") return void res.status(403).json({ error: "forbidden" });
    next();
  });

  const actorId = (res: Response): number => res.locals.session!.user.id;
  const fail = (res: Response, error: unknown, next: (e?: unknown) => void) => {
    if (error instanceof OfficialStatsError) return void res.status(ERROR_STATUS[error.code]).json({ error: error.code });
    next(error);
  };

  router.get("/", async (req: Request, res, next) => {
    const q = querySchema.safeParse(req.query);
    if (!q.success) return void res.status(400).json({ error: "invalid_query" });
    try {
      res.json({ counts: await statusCounts(db), list: await listStats(db, q.data), sources: await listSources(db) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/import", async (req, res, next) => {
    const body = importSchema.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "invalid_body" });
    try {
      // A dry run validates only; nothing is written.
      if (body.data.dryRun) return void res.json({ dryRun: true, report: validateStatsCsv(body.data.csv, await registeredSources(db)).report });
      res.json({ dryRun: false, report: await importStatsCsv(db, body.data.csv, { actorUserId: actorId(res), origin: "upload" }) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/approve", async (req, res, next) => {
    const p = idSchema.safeParse(req.params);
    if (!p.success) return void res.status(400).json({ error: "invalid_id" });
    try {
      res.json(await approveStat(db, p.data.id, actorId(res)));
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.post("/:id/reject", async (req, res, next) => {
    const p = idSchema.safeParse(req.params);
    const b = rejectSchema.safeParse(req.body);
    if (!p.success || !b.success) return void res.status(400).json({ error: "invalid_body" });
    try {
      await rejectStat(db, p.data.id, actorId(res), b.data.reason);
      res.json({ ok: true });
    } catch (error) {
      fail(res, error, next);
    }
  });

  // Retire an ACTIVE row that turned out wrong (reason required, audited). Reject stays pending-only.
  router.post("/:id/retire", async (req, res, next) => {
    const p = idSchema.safeParse(req.params);
    const b = rejectSchema.safeParse(req.body);
    if (!p.success || !b.success) return void res.status(400).json({ error: "invalid_body" });
    try {
      await retireStat(db, p.data.id, actorId(res), b.data.reason);
      res.json({ ok: true });
    } catch (error) {
      fail(res, error, next);
    }
  });

  return router;
}
