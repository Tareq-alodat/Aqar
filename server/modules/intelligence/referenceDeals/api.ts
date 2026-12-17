import { Router, type NextFunction, type Request, type Response } from "express";
import type { Knex } from "knex";
import multer from "multer";
import { z } from "zod";
import { MAX_UPLOAD_BYTES } from "../../../../app/kernel/shared";
import {
  REFERENCE_ERROR_STATUS,
  batchDecisionSchema,
  batchInputSchema,
  batchListQuerySchema,
  batchReturnSchema,
  batchRollbackSchema,
  officeInputSchema,
} from "../../../../app/modules/intelligence/shared";
import { getStaffAccess, hashIp, requestMeta, type Actor, type PrivateStorage, type Secrets } from "../../../kernel";
import {
  addDeal,
  createBatch,
  decideBatch,
  getBatch,
  importExcel,
  listBatches,
  parseDeal,
  readScan,
  removeDeal,
  returnBatch,
  rollbackBatch,
  submitBatch,
  updateDeal,
  uploadScan,
} from "./batchService";
import { ReferenceDealsError } from "./errors";
import { referenceDealsEnabled } from "./flag";
import { createOffice, listLinkableOrganizations, listOffices } from "./officeService";

/**
 * /api/v1/backoffice/reference-deals (SPEC §28.9, milestone 12a): partner offices, batches, deals, the Excel import,
 * the signed scan and the two-step approval. Staff only (the super_admin, or a supervisor with an active profile),
 * always `private, no-store`, scope by the office's area (out of scope = 404). With the flag `reference_deals` off
 * every path answers 404 as if it did not exist. Nothing here is public. The Word form and the Excel template are
 * page downloads (`app/modules/intelligence/routes/backoffice-reference-deals-*.ts`).
 */

export interface ReferenceDealsApiDeps {
  db: Knex;
  ipHashSecret: Buffer;
  secrets: () => Secrets;
  /** The signed scans (encrypted, never served by URL). */
  files: PrivateStorage;
  enabled?: boolean;
}

const idSchema = z.coerce.number().int().positive().max(2_147_483_647);
const dealIdSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, parts: 6 } }).single("file");

export function referenceDealsRouter(deps: ReferenceDealsApiDeps): Router {
  const router = Router();
  const { db } = deps;
  // Read per request (flags change without a restart); `deps.enabled` fixes it (tests).
  router.use(async (_req, res, next) => {
    if (!(deps.enabled ?? referenceDealsEnabled({ user: res.locals.session?.user }))) return void res.status(404).json({ error: "not_found" });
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
  const ctx = (req: Request) => ({ ipHash: hashIp(requestMeta(req).ip, deps.ipHashSecret) });
  const fail = (res: Response, next: NextFunction, error: unknown) => {
    if (error instanceof ReferenceDealsError) return void res.status(REFERENCE_ERROR_STATUS[error.code]).json({ error: error.code, ...(error.details ?? {}) });
    next(error);
  };
  const handle =
    (fn: (req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        await fn(req, res);
      } catch (error) {
        fail(res, next, error);
      }
    };
  const batchId = (req: Request, res: Response): number | null => {
    const p = idSchema.safeParse(req.params.id);
    if (!p.success) {
      res.status(404).json({ error: "not_found" });
      return null;
    }
    return p.data;
  };
  const withFile = (req: Request, res: Response, next: NextFunction) =>
    upload(req, res, (error: unknown) => {
      if (!error) return next();
      if (error instanceof multer.MulterError) return void res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "document_too_large" : "invalid_input" });
      next(error);
    });

  router.get(
    "/offices",
    handle(async (_req, res) => {
      res.json({ offices: await listOffices(db, actor(res)), organizations: await listLinkableOrganizations(db, actor(res)) });
    }),
  );

  router.post(
    "/offices",
    handle(async (req, res) => {
      const input = officeInputSchema.safeParse(req.body ?? {});
      if (!input.success) return void res.status(400).json({ error: "invalid_input", fields: Object.fromEntries(input.error.issues.map((i) => [String(i.path[0]), "invalid"])) });
      res.status(201).json({ office: await createOffice(db, actor(res), input.data, deps.secrets, ctx(req)) });
    }),
  );

  router.get(
    "/batches",
    handle(async (req, res) => {
      const q = batchListQuerySchema.safeParse(req.query);
      if (!q.success) return void res.status(400).json({ error: "invalid_query" });
      res.json(await listBatches(db, actor(res), q.data));
    }),
  );

  router.post(
    "/batches",
    handle(async (req, res) => {
      const input = batchInputSchema.safeParse(req.body ?? {});
      if (!input.success) return void res.status(400).json({ error: "invalid_input", fields: Object.fromEntries(input.error.issues.map((i) => [String(i.path[0]), i.message === "before_start" ? "before_start" : "invalid"])) });
      res.status(201).json(await createBatch(db, actor(res), input.data, ctx(req)));
    }),
  );

  router.get(
    "/batches/:id",
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id !== null) res.json(await getBatch({ db, secrets: deps.secrets }, actor(res), id));
    }),
  );

  router.post(
    "/batches/:id/deals",
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      const parsed = parseDeal(req.body ?? {});
      if (!parsed.ok) return void res.status(400).json({ error: "invalid_input", fields: parsed.fields });
      res.status(201).json(await addDeal({ db, secrets: deps.secrets }, actor(res), id, parsed.deal, ctx(req)));
    }),
  );

  router.put(
    "/batches/:id/deals/:dealId",
    handle(async (req, res) => {
      const id = batchId(req, res);
      const dealId = dealIdSchema.safeParse(req.params.dealId);
      if (id === null) return;
      if (!dealId.success) return void res.status(404).json({ error: "not_found" });
      const parsed = parseDeal(req.body ?? {});
      if (!parsed.ok) return void res.status(400).json({ error: "invalid_input", fields: parsed.fields });
      await updateDeal({ db, secrets: deps.secrets }, actor(res), id, dealId.data, parsed.deal, ctx(req));
      res.json({ ok: true });
    }),
  );

  router.delete(
    "/batches/:id/deals/:dealId",
    handle(async (req, res) => {
      const id = batchId(req, res);
      const dealId = dealIdSchema.safeParse(req.params.dealId);
      if (id === null) return;
      if (!dealId.success) return void res.status(404).json({ error: "not_found" });
      await removeDeal(db, actor(res), id, dealId.data, ctx(req));
      res.json({ ok: true });
    }),
  );

  router.post(
    "/batches/:id/excel",
    withFile,
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      const dryRun = z.enum(["1", "0", "true", "false"]).default("0").safeParse(req.query.dryRun);
      if (!req.file || !dryRun.success) return void res.status(400).json({ error: "invalid_input" });
      res.json(await importExcel({ db, secrets: deps.secrets }, actor(res), id, req.file.buffer, { dryRun: dryRun.data === "1" || dryRun.data === "true" }, ctx(req)));
    }),
  );

  router.post(
    "/batches/:id/scan",
    withFile,
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      if (!req.file) return void res.status(400).json({ error: "invalid_input" });
      await uploadScan({ db, files: deps.files, secrets: deps.secrets }, actor(res), id, req.file.buffer, ctx(req));
      res.json({ ok: true });
    }),
  );

  // The signed scan (staff in scope; every view audited). PDFs only as downloads, never rendered inline.
  router.get(
    "/batches/:id/scan",
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      const scan = await readScan({ db, files: deps.files, secrets: deps.secrets }, actor(res), id, ctx(req));
      const pdf = scan.contentType === "application/pdf";
      res
        .set({
          "Content-Type": scan.contentType,
          "Content-Disposition": `${pdf ? "attachment" : "inline"}; filename="${scan.formNumber}.${pdf ? "pdf" : "webp"}"`,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Robots-Tag": "noindex",
        })
        .send(scan.data);
    }),
  );

  router.post(
    "/batches/:id/submit",
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      await submitBatch({ db }, actor(res), id, ctx(req));
      res.json({ ok: true });
    }),
  );

  router.post(
    "/batches/:id/decide",
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      const body = batchDecisionSchema.safeParse(req.body ?? {});
      if (!body.success) return void res.status(400).json({ error: "invalid_input" });
      res.json(await decideBatch(db, actor(res), id, body.data.decisions, ctx(req)));
    }),
  );

  router.post(
    "/batches/:id/return",
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      const body = batchReturnSchema.safeParse(req.body ?? {});
      if (!body.success) return void res.status(400).json({ error: "invalid_input" });
      await returnBatch(db, actor(res), id, body.data.note, ctx(req));
      res.json({ ok: true });
    }),
  );

  router.post(
    "/batches/:id/rollback",
    handle(async (req, res) => {
      const id = batchId(req, res);
      if (id === null) return;
      const body = batchRollbackSchema.safeParse(req.body ?? {});
      if (!body.success) return void res.status(400).json({ error: "invalid_input" });
      res.json(await rollbackBatch(db, actor(res), id, body.data.reason, ctx(req)));
    }),
  );

  return router;
}
