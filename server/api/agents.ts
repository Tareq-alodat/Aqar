import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { AGENT_DOCUMENT_LIMITS, MAX_UPLOAD_BYTES, type AgentDocumentKind } from "../../app/shared/constants";
import {
  AGENT_ERROR_STATUS,
  agentAnswerSchema,
  agentApplicationSchema,
  agentIssueCodes,
  licenseRenewalSchema,
  renewalAnswerSchema,
  type AgentErrorCode,
} from "../../app/shared/schemas/agents";
import { requestMeta } from "../kernel/middleware/authenticate";
import { requireAuth } from "../kernel/middleware/requireAuth";
import { AgentError, answerApplication, getMyAgentStatus, submitRegistration, submitRenewal, type AgentDeps, type UploadedFile } from "../services/agentService";
import { take, type Limiters } from "../kernel/services/rateLimitService";
import { hashIp } from "../kernel/services/tokenService";

/**
 * The applicant's own agent registration and office licence renewal (SPEC §3, milestone 7c).
 * Multipart forms: text fields plus files per kind (`license`, `commercial_registration`,
 * `other`, `logo`; ≤ 10 MB each). Responses carry the applicant's own data only and are never
 * cached; staff notes, history and document contents are not included.
 */

export interface AgentsApiDeps extends AgentDeps {
  limiters?: Limiters;
  ipHashSecret: Buffer;
}

const FILE_FIELDS = (Object.keys(AGENT_DOCUMENT_LIMITS) as AgentDocumentKind[]).map((name) => ({ name, maxCount: AGENT_DOCUMENT_LIMITS[name] }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 10, fields: 40, fieldSize: 4096, parts: 60 },
}).fields(FILE_FIELDS);

/** Files from multer, as `{ kind, data }` in field order. */
export function filesFrom(req: Request): UploadedFile[] {
  const grouped = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  return FILE_FIELDS.flatMap(({ name }) => (grouped[name] ?? []).map((f) => ({ kind: name, data: f.buffer })));
}

const idParam = z.coerce.number().int().positive().max(2_147_483_647);

export function agentsRouter(deps: AgentsApiDeps): Router {
  const router = Router();
  router.use("/my/agent-application", requireAuth, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  const userId = (res: Response) => res.locals.session!.user.id as number;
  const ctx = (req: Request) => ({ ipHash: hashIp(requestMeta(req).ip, deps.ipHashSecret) });

  const fail = (res: Response, next: NextFunction, error: unknown) => {
    if (error instanceof AgentError) {
      return void res.status(AGENT_ERROR_STATUS[error.code]).json(error.unchanged ? { error: error.code, unchanged: error.unchanged } : { error: error.code });
    }
    next(error);
  };

  /** Per-user upload limit before parsing (a flood costs no memory), then multipart parsing. */
  const withUpload = async (req: Request, res: Response, next: NextFunction) => {
    if (deps.limiters) {
      const r = await take(deps.limiters.uploads, `user:${userId(res)}`);
      if (!r.ok) return void res.set("Retry-After", String(r.retryAfterS)).status(429).json({ error: "rate_limited" satisfies AgentErrorCode });
    }
    upload(req, res, (error: unknown) => {
      if (!error) return next();
      if (error instanceof multer.MulterError) {
        const code: AgentErrorCode = error.code === "LIMIT_FILE_SIZE" ? "document_too_large" : error.code === "LIMIT_UNEXPECTED_FILE" || error.code === "LIMIT_FILE_COUNT" ? "too_many_documents" : "invalid_input";
        return void res.status(AGENT_ERROR_STATUS[code]).json({ error: code });
      }
      next(error);
    });
  };

  const invalid = (res: Response, error: z.ZodError) => res.status(400).json({ error: "invalid_input", fields: agentIssueCodes(error) });

  router.get("/my/agent-application", async (_req, res, next) => {
    try {
      res.json(await getMyAgentStatus(deps.db, userId(res)));
    } catch (error) {
      fail(res, next, error);
    }
  });

  router.post("/my/agent-application", withUpload, async (req, res, next) => {
    const input = agentApplicationSchema.safeParse(req.body ?? {});
    if (!input.success) return void invalid(res, input.error);
    try {
      const id = await submitRegistration(deps, userId(res), input.data, filesFrom(req), ctx(req));
      res.status(201).json({ id, status: "submitted" });
    } catch (error) {
      fail(res, next, error);
    }
  });

  router.post("/my/agent-application/renewal", withUpload, async (req, res, next) => {
    const input = licenseRenewalSchema.safeParse(req.body ?? {});
    if (!input.success) return void invalid(res, input.error);
    try {
      const id = await submitRenewal(deps, userId(res), input.data, filesFrom(req), ctx(req));
      res.status(201).json({ id, status: "submitted" });
    } catch (error) {
      fail(res, next, error);
    }
  });

  // Answer a request for more information (registration or renewal: the schema follows the application).
  router.post("/my/agent-application/:id/answer", withUpload, async (req, res, next) => {
    const id = idParam.safeParse(req.params.id);
    if (!id.success) return void res.status(404).json({ error: "not_found" });
    try {
      const row = await deps.db("agent_applications").where({ id: id.data, user_id: userId(res) }).first("kind");
      if (!row) return void res.status(404).json({ error: "not_found" });
      const input = row.kind === "renewal" ? renewalAnswerSchema.safeParse(req.body ?? {}) : agentAnswerSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await answerApplication(deps, userId(res), id.data, { ...input.data, kind: row.kind } as Parameters<typeof answerApplication>[3], filesFrom(req), ctx(req));
      res.json({ id: id.data, status: "under_review" });
    } catch (error) {
      fail(res, next, error);
    }
  });

  return router;
}
