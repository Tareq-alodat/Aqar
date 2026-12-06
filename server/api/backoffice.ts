import { Router, type NextFunction, type Request, type Response } from "express";
import type { Knex } from "knex";
import { z } from "zod";
import {
  approveSchema,
  typeCorrectionSchema,
  BACKOFFICE_ERROR_STATUS,
  capacitySchema,
  leaveSchema,
  idParamSchema,
  issueCodes,
  queueQuerySchema,
  reassignSchema,
  rejectSchema,
  returnSchema,
  scopesSchema,
  supervisorActiveSchema,
  supervisorCreateSchema,
  supervisorUpdateSchema,
  type BackofficeErrorCode,
  bulkApproveSchema,
  countrySettingsSchema,
  dlsCheckSchema,
  priceProposalSchema,
  type CountrySettingsInput as CountrySettingsForm,
} from "../../app/shared/schemas/backoffice";
import type { Secrets } from "../kernel";
import type { AgentDeps } from "../modules/organizations/services/agentService";
import { requestMeta } from "../kernel";
import { AssignmentError, reassignListing } from "../services/assignmentService";
import { approveListing, bulkApprove, correctListingType, getReview, listQueue, ModerationError, rejectListing, returnListing, viewListerPhone } from "../services/moderationService";
import { DlsError, recordDlsCheck } from "../services/dlsService";
import { listCountrySettings, SettingsError, updateCountrySettings, type CountrySettingsInput } from "../kernel";

/** The settings form (this module's schema) and the kernel's settings service have exactly the same keys. */
type SameKeys<A, B> = [keyof A] extends [keyof B] ? ([keyof B] extends [keyof A] ? true : never) : never;
const settingsKeysMatch: SameKeys<CountrySettingsForm, CountrySettingsInput> = true;
void settingsKeysMatch;
import { listingProposals, proposePrice, staffRemoveImage, staffReorderImages, staffSave, StaffEditError } from "../services/staffEditService";
import type { SubmissionDeps } from "../services/submissionService";
import { reorderSchema, staffSaveSchema } from "../../app/shared/schemas/listingForm";
import {
  AvailabilityError,
  backupCandidates,
  cancelLeave,
  listLeaves,
  recordLeave,
  setMaxOpenListings,
  supervisorStatus,
} from "../services/availabilityService";
import { getStaffAccess, type Actor } from "../kernel";
import { AgentError } from "../modules/organizations/services/agentService";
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
} from "../modules/organizations/services/agentReviewService";
import { AGENT_ERROR_STATUS, agentApproveSchema, agentIssueCodes, agentQueueQuerySchema, agentRejectSchema, agentRequestInfoSchema } from "../../app/modules/organizations/schemas/agents";
import {
  createSupervisor,
  getSupervisor,
  listSupervisors,
  resetSupervisorPassword,
  scopeAreaTree,
  scopeCountries,
  setSupervisorActive,
  setSupervisorScopes,
  SupervisorError,
  updateSupervisor,
} from "../services/supervisorService";
import { hashIp } from "../kernel";

/**
 * /api/v1/backoffice (SPEC §9). Staff only: the super_admin, or a supervisor
 * with an active profile. Every response is `private, no-store`. Supervisor
 * management and reassignment are super_admin only.
 */

export interface BackofficeDeps {
  db: Knex;
  /** Key for the IP hash stored with audit entries. */
  ipHashSecret: Buffer;
  /** Decrypts the lister's phone for "show phone" (SPEC §8, audited). */
  phoneSecrets: () => Secrets;
  /** Agent registrations (milestone 7c): private documents; omitted only in tests of other routes. */
  agents?: AgentDeps;
  /** Staff edits of listings (milestone 7d): the wizard's storage and services. */
  submission?: SubmissionDeps;
}

const countrySchema = z.object({ country: z.string().regex(/^[A-Za-z]{2}$/).transform((v) => v.toUpperCase()).default("JO") });

export function backofficeRouter(deps: BackofficeDeps): Router {
  const router = Router();
  const { db } = deps;

  router.use(async (_req, res, next) => {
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
    if (
      error instanceof SupervisorError ||
      error instanceof AssignmentError ||
      error instanceof ModerationError ||
      error instanceof AvailabilityError ||
      error instanceof DlsError ||
      error instanceof StaffEditError ||
      error instanceof SettingsError
    ) {
      const code = error.code as BackofficeErrorCode;
      return void res.status(BACKOFFICE_ERROR_STATUS[code]).json({ error: code });
    }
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

  // ── Supervisors (super_admin) ───────────────────────────────────────────
  router.use("/supervisors", superAdminOnly);
  router.use("/areas", superAdminOnly);

  router.get(
    "/supervisors",
    handle(async (_req, res) => {
      res.json({ supervisors: await listSupervisors(db, actor(res)) });
    }),
  );

  router.post(
    "/supervisors",
    handle(async (req, res) => {
      const input = supervisorCreateSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      const created = await createSupervisor(db, actor(res), input.data, ctx(req));
      // The one-time password is in this response only; it is never stored or logged.
      res.status(201).json(created);
    }),
  );

  router.get(
    "/supervisors/:id",
    withId(async (_req, res, id) => {
      res.json({ supervisor: await getSupervisor(db, actor(res), id) });
    }),
  );

  router.patch(
    "/supervisors/:id",
    withId(async (req, res, id) => {
      const input = supervisorUpdateSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await updateSupervisor(db, actor(res), id, input.data, ctx(req));
      res.json({ supervisor: await getSupervisor(db, actor(res), id) });
    }),
  );

  router.put(
    "/supervisors/:id/scopes",
    withId(async (req, res, id) => {
      const input = scopesSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      const result = await setSupervisorScopes(db, actor(res), id, input.data, ctx(req));
      res.json(result);
    }),
  );

  router.post(
    "/supervisors/:id/active",
    withId(async (req, res, id) => {
      const input = supervisorActiveSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.json(await setSupervisorActive(db, actor(res), id, input.data, ctx(req)));
    }),
  );

  router.post(
    "/supervisors/:id/password-reset",
    withId(async (req, res, id) => {
      res.json(await resetSupervisorPassword(db, actor(res), id, ctx(req)));
    }),
  );

  router.get(
    "/areas",
    handle(async (req, res) => {
      const q = countrySchema.safeParse(req.query);
      if (!q.success) return void invalid(res, q.error);
      res.json({ countries: await scopeCountries(db), areas: await scopeAreaTree(db, q.data.country) });
    }),
  );

  // ── Supervisor availability (SPEC §4.2 B) ───────────────────────────────
  // The super_admin for any supervisor; a supervisor for themselves (/me).
  const availabilityOf = async (id: number) => ({
    status: await supervisorStatus(db, id),
    leaves: await listLeaves(db, { id, role: "supervisor" }, id),
    backups: await backupCandidates(db, id),
  });

  router.get(
    "/supervisors/:id/availability",
    withId(async (_req, res, id) => {
      await getSupervisor(db, actor(res), id); // 404 for a non-supervisor
      res.json(await availabilityOf(id));
    }),
  );

  router.post(
    "/supervisors/:id/leaves",
    withId(async (req, res, id) => {
      const input = leaveSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.status(201).json(await recordLeave(db, actor(res), id, input.data, ctx(req)));
    }),
  );

  router.put(
    "/supervisors/:id/capacity",
    withId(async (req, res, id) => {
      const input = capacitySchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await setMaxOpenListings(db, actor(res), id, input.data.maxOpenListings, ctx(req));
      res.json({ status: await supervisorStatus(db, id) });
    }),
  );

  router.get(
    "/me/availability",
    handle(async (_req, res) => {
      const me = actor(res);
      if (me.role !== "supervisor") return void res.status(403).json({ error: "forbidden" });
      res.json(await availabilityOf(me.id));
    }),
  );

  router.post(
    "/me/leaves",
    handle(async (req, res) => {
      const me = actor(res);
      if (me.role !== "supervisor") return void res.status(403).json({ error: "forbidden" });
      const input = leaveSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.status(201).json(await recordLeave(db, me, me.id, input.data, ctx(req)));
    }),
  );

  router.post(
    "/leaves/:id/cancel",
    withId(async (req, res, id) => {
      await cancelLeave(db, actor(res), id, ctx(req));
      res.json({ cancelled: true });
    }),
  );

  // ── Moderation (SPEC §4.2, §9): queues, review, decisions ───────────────
  router.get(
    "/listings",
    handle(async (req, res) => {
      const q = queueQuerySchema.safeParse(req.query);
      if (!q.success) return void invalid(res, q.error);
      res.json(await listQueue(db, actor(res), { queue: q.data.queue, supervisorId: q.data.supervisor ?? null, page: q.data.page }));
    }),
  );

  router.get(
    "/listings/:id",
    withId(async (_req, res, id) => {
      res.json({ review: await getReview(db, actor(res), id) });
    }),
  );

  router.post(
    "/listings/:id/approve",
    withId(async (req, res, id) => {
      const input = approveSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await approveListing(db, actor(res), id, input.data, ctx(req));
      res.json({ status: "published" });
    }),
  );

  // Correct or confirm a migrated listing's property type and zoning (SPEC §4.1).
  router.post(
    "/listings/:id/type",
    withId(async (req, res, id) => {
      const input = typeCorrectionSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await correctListingType(db, actor(res), id, input.data, ctx(req));
      res.json({ propertyType: input.data.propertyType });
    }),
  );

  router.post(
    "/listings/:id/reject",
    withId(async (req, res, id) => {
      const input = rejectSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await rejectListing(db, actor(res), id, input.data, ctx(req));
      res.json({ status: "rejected" });
    }),
  );

  router.post(
    "/listings/:id/return",
    withId(async (req, res, id) => {
      const input = returnSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await returnListing(db, actor(res), id, input.data, ctx(req));
      res.json({ status: "returned" });
    }),
  );

  // The lister's real phone (SPEC §8): in scope only, every view audited, never cached.
  router.get(
    "/listings/:id/contact",
    withId(async (req, res, id) => {
      res.json({ phone: await viewListerPhone(db, actor(res), id, deps.phoneSecrets, ctx(req)) });
    }),
  );

  // ── Listing assignment (super_admin) ────────────────────────────────────
  router.post(
    "/listings/:id/assignment",
    superAdminOnly,
    withId(async (req, res, id) => {
      const input = reassignSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.json(await reassignListing(db, actor(res), id, { ...input.data, ...ctx(req) }));
    }),
  );

  // ── Agent registrations and licence renewals (SPEC §3, §9) ──────────────
  // Scope by the office area; decisions by the assignee or the super_admin; phone and documents audited.
  const agents = deps.agents;
  if (agents) {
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
  }

  // ── Milestone 7d: bulk approve, DLS checks, staff edits, price proposals, settings ──

  router.post(
    "/listings/bulk-approve",
    handle(async (req, res) => {
      const input = bulkApproveSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.json(await bulkApprove(db, actor(res), input.data.ids, ctx(req)));
    }),
  );

  /** A DLS check copied by hand for one identifier (SPEC §2.4): marks it verified; audited. */
  router.post(
    "/listings/:id/identifiers/:identifierId/dls-check",
    withId(async (req, res, id) => {
      const identifierId = idParamSchema.safeParse(req.params.identifierId);
      if (!identifierId.success) return void res.status(404).json({ error: "not_found" });
      const input = dlsCheckSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      const { lng, lat, ...rest } = input.data;
      await recordDlsCheck(db, actor(res), id, identifierId.data, { ...rest, point: { lng, lat } }, ctx(req));
      res.status(201).json({ verified: true });
    }),
  );

  if (deps.submission) {
    const submission = deps.submission;
    /** Staff edit (SPEC §9): one or more wizard steps in one save; 409 `edit_conflict` when the listing changed meanwhile. */
    router.patch(
      "/listings/:id",
      withId(async (req, res, id) => {
        const input = staffSaveSchema.safeParse(req.body ?? {});
        if (!input.success) return void invalid(res, input.error);
        res.json(await staffSave(submission, actor(res), id, input.data, ctx(req)));
      }),
    );
    router.delete(
      "/listings/:id/images/:imageId",
      withId(async (req, res, id) => {
        const imageId = idParamSchema.safeParse(req.params.imageId);
        if (!imageId.success) return void res.status(404).json({ error: "not_found" });
        await staffRemoveImage(submission, actor(res), id, imageId.data, ctx(req));
        res.status(204).end();
      }),
    );
    router.put(
      "/listings/:id/images/order",
      withId(async (req, res, id) => {
        const input = reorderSchema.safeParse(req.body ?? {});
        if (!input.success) return void invalid(res, input.error);
        await staffReorderImages(submission, actor(res), id, input.data.ids, ctx(req));
        res.status(204).end();
      }),
    );
  }

  /** Price proposals for a published listing (the price is the commission base, SPEC §19). */
  router.get(
    "/listings/:id/price-proposals",
    withId(async (_req, res, id) => {
      await getReview(db, actor(res), id); // scope: an out-of-scope listing is not found
      res.json({ proposals: await listingProposals(db, id) });
    }),
  );
  router.post(
    "/listings/:id/price-proposals",
    withId(async (req, res, id) => {
      const input = priceProposalSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.status(201).json(await proposePrice(db, actor(res), id, input.data, ctx(req)));
    }),
  );

  // ── Country settings (super_admin) ──
  router.use("/settings", superAdminOnly);
  router.get(
    "/settings",
    handle(async (_req, res) => {
      res.json({ countries: await listCountrySettings(db, actor(res)) });
    }),
  );
  router.put(
    "/settings/:country",
    handle(async (req, res) => {
      const code = z.string().regex(/^[A-Za-z]{2}$/).safeParse(req.params.country);
      if (!code.success) return void res.status(404).json({ error: "not_found" });
      const input = countrySettingsSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.json({ country: await updateCountrySettings(db, actor(res), code.data.toUpperCase(), input.data, ctx(req)) });
    }),
  );

  router.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  return router;
}
