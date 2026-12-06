import { Router, type NextFunction, type Request, type Response } from "express";
import type { Knex } from "knex";
import { z } from "zod";
import { idParamSchema, issueCodes, reassignSchema } from "../../../app/kernel/shared";
import { AGENT_ERROR_STATUS, agentApproveSchema, agentIssueCodes, agentQueueQuerySchema, agentRejectSchema, agentRequestInfoSchema } from "../../../app/modules/organizations/shared";
import { getStaffAccess, hashIp, requestMeta, type Actor, type Secrets } from "../../kernel";
import { AgentError, type AgentDeps } from "./services/agentService";
import {
  agentQueueCounts,
  approveAgentApplication,
  getAgentReview,
  listAgentQueue,
  listCompanyLicenses,
  readApplicationDocument,
  reassignAgentApplication,
  rejectAgentApplication,
  requestAgentInfo,
  viewApplicationPhone,
} from "./services/agentReviewService";

/**
 * The agent-registration part of /api/v1/backoffice (SPEC §3, §9): registrations and licence renewals, offices'
 * licences. Mounted by the composition root at `/backoffice`, before the moderation back-office router; it
 * answers only its own paths and passes every other request on. Same rules as the rest of the back office:
 * staff only (the super_admin, or a supervisor with an active profile), `private, no-store`, scope by the office
 * area, decisions by the assignee or the super_admin, phone and documents audited.
 */

export interface AgentsBackofficeDeps {
  db: Knex;
  /** Key for the IP hash stored with audit entries. */
  ipHashSecret: Buffer;
  /** Decrypts the office's contact mobile for "show phone" (audited). */
  phoneSecrets: () => Secrets;
  /** Private documents. */
  agents: AgentDeps;
}

export function agentsBackofficeRouter(deps: AgentsBackofficeDeps): Router {
  const router = Router();
  const { db, agents } = deps;

  router.use(["/agent-applications", "/licenses"], async (_req, res, next) => {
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
  const superAdminOnly = (_req: Request, res: Response, next: NextFunction) => {
    if (res.locals.session!.user.role !== "super_admin") return void res.status(403).json({ error: "forbidden" });
    next();
  };

  const fail = (res: Response, next: NextFunction, error: unknown) => {
    if (error instanceof AgentError) return void res.status(AGENT_ERROR_STATUS[error.code]).json({ error: error.code });
    next(error);
  };

  const handle =
    (fn: (req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await fn(req, res);
      } catch (error) {
        fail(res, next, error);
      }
    };

  const withId =
    (fn: (req: Request, res: Response, id: number) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      const id = idParamSchema.safeParse(req.params.id);
      if (!id.success) return void res.status(404).json({ error: "not_found" });
      try {
        await fn(req, res, id.data);
      } catch (error) {
        fail(res, next, error);
      }
    };

  const invalid = (res: Response, error: z.ZodError) => res.status(400).json({ error: "invalid_input", fields: issueCodes(error) });
  const invalidAgent = (res: Response, error: z.ZodError) => res.status(400).json({ error: "invalid_input", fields: agentIssueCodes(error) });

  router.get(
    "/agent-applications",
    handle(async (req, res) => {
      const q = agentQueueQuerySchema.safeParse(req.query);
      if (!q.success) return void invalidAgent(res, q.error);
      res.json({ ...(await listAgentQueue(db, actor(res), q.data)), counts: await agentQueueCounts(db, actor(res)) });
    }),
  );

  router.get(
    "/agent-applications/:id",
    withId(async (_req, res, id) => {
      res.json({ review: await getAgentReview(db, actor(res), id) });
    }),
  );

  router.get(
    "/agent-applications/:id/contact",
    withId(async (req, res, id) => {
      res.json({ phone: await viewApplicationPhone(db, actor(res), id, deps.phoneSecrets, ctx(req)) });
    }),
  );

  // A document (staff in scope; every view audited). PDFs only as downloads, never rendered inline.
  router.get(
    "/agent-applications/:id/documents/:docId",
    withId(async (req, res, id) => {
      const docId = idParamSchema.safeParse(req.params.docId);
      if (!docId.success) return void res.status(404).json({ error: "not_found" });
      const doc = await readApplicationDocument(agents, actor(res), id, docId.data, ctx(req));
      const pdf = doc.contentType === "application/pdf";
      res
        .set({
          "Content-Type": doc.contentType,
          "Content-Disposition": `${pdf ? "attachment" : "inline"}; filename="${doc.kind}-${id}-${docId.data}.${pdf ? "pdf" : "webp"}"`,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Robots-Tag": "noindex",
        })
        .send(doc.data);
    }),
  );

  router.post(
    "/agent-applications/:id/approve",
    withId(async (req, res, id) => {
      const input = agentApproveSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalidAgent(res, input.error);
      res.json({ status: "approved", ...(await approveAgentApplication(agents, actor(res), id, input.data, ctx(req))) });
    }),
  );

  router.post(
    "/agent-applications/:id/reject",
    withId(async (req, res, id) => {
      const input = agentRejectSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalidAgent(res, input.error);
      await rejectAgentApplication(db, actor(res), id, input.data, ctx(req));
      res.json({ status: "rejected" });
    }),
  );

  router.post(
    "/agent-applications/:id/request-info",
    withId(async (req, res, id) => {
      const input = agentRequestInfoSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalidAgent(res, input.error);
      await requestAgentInfo(db, actor(res), id, input.data, ctx(req));
      res.json({ status: "info_requested" });
    }),
  );

  router.post(
    "/agent-applications/:id/assignment",
    superAdminOnly,
    withId(async (req, res, id) => {
      const input = reassignSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await reassignAgentApplication(db, actor(res), id, input.data, ctx(req));
      res.json({ assigned: input.data.supervisorId });
    }),
  );

  router.get(
    "/licenses",
    handle(async (req, res) => {
      const q = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) }).safeParse(req.query);
      if (!q.success) return void invalid(res, q.error);
      res.json(await listCompanyLicenses(db, actor(res), q.data));
    }),
  );

  return router;
}
