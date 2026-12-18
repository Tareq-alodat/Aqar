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
} from "../../../app/modules/moderation/shared";
import type { Secrets } from "../../kernel";
import type { AgentDeps } from "../organizations";
import { isFeatureEnabled, requestMeta } from "../../kernel";
import { AssignmentError, reassignListing } from "./services/assignmentService";
import {
  approveListing,
  bulkApprove,
  correctListingType,
  decideListingFlag,
  getListingFlags,
  getReview,
  listQueue,
  ModerationError,
  raiseListingFlag,
  rejectListing,
  returnListing,
  viewListerPhone,
} from "./services/moderationService";
import { decideFlagSchema, duplicateMatchDecisionSchema, raiseFlagSchema } from "../../../app/modules/risk/shared";
import { matchLinkSchema } from "../../../app/modules/moderation/shared";
import { decideDuplicateMatch, duplicateMatches, linkToSameListerProperty } from "./services/duplicateMatchService";
import { DlsError, recordDlsCheck } from "../listings";
import { listCountrySettings, SettingsError, updateCountrySettings, type CountrySettingsInput } from "../../kernel";

/** The settings form (this module's schema) and the kernel's settings service have exactly the same keys. */
type SameKeys<A, B> = [keyof A] extends [keyof B] ? ([keyof B] extends [keyof A] ? true : never) : never;
const settingsKeysMatch: SameKeys<CountrySettingsForm, CountrySettingsInput> = true;
void settingsKeysMatch;
import { listingProposals, proposePrice, staffRemoveImage, staffReorderImages, staffSave, StaffEditError } from "./services/staffEditService";
import type { SubmissionDeps } from "../listings";
import { reorderSchema, staffSaveSchema } from "../../../app/modules/listings/shared";
import {
  AvailabilityError,
  backupCandidates,
  cancelLeave,
  listLeaves,
  recordLeave,
  setMaxOpenListings,
  supervisorStatus,
} from "./services/availabilityService";
import { getStaffAccess, type Actor } from "../../kernel";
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
} from "./services/supervisorService";
import { hashIp } from "../../kernel";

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
  /** Agent registrations (milestone 7c): mounted as the organizations module's own back-office router (server/app/api.ts); omitted only in tests of other routes. */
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
      res.json(await listQueue(db, actor(res), { queue: q.data.queue, status: q.data.status, supervisorId: q.data.supervisor ?? null, page: q.data.page, flag: isFeatureEnabled("duplicate_match_check", { user: res.locals.session?.user }) ? q.data.flag : undefined }));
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

  // ── Risk flags (SPEC §31, milestone 7e-risk): staff in scope, never on their own listing ──
  router.get(
    "/listings/:id/flags",
    withId(async (_req, res, id) => {
      res.json(await getListingFlags(db, actor(res), id));
    }),
  );

  router.post(
    "/listings/:id/flags",
    withId(async (req, res, id) => {
      const input = raiseFlagSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      res.status(201).json({ id: await raiseListingFlag(db, actor(res), id, input.data, ctx(req)) });
    }),
  );

  router.post(
    "/listings/:id/flags/:flagId/decision",
    withId(async (req, res, id) => {
      const input = decideFlagSchema.safeParse({ ...(req.body ?? {}), flagId: req.params.flagId });
      if (!input.success) return void invalid(res, input.error);
      await decideListingFlag(db, actor(res), id, input.data, ctx(req));
      res.json({ status: input.data.decision });
    }),
  );

  // ── The duplicate-match screen (SPEC §40.1a, flag `duplicate_match_check`): off, these answer not found ──
  router.get(
    "/listings/:id/matches",
    withId(async (_req, res, id) => {
      await getReview(db, actor(res), id); // scope: an out-of-scope listing is not found
      const matches = await duplicateMatches(db, actor(res), id);
      if (!matches) return void res.status(404).json({ error: "not_found" });
      res.json({ matches });
    }),
  );

  router.post(
    "/listings/:id/matches/decision",
    withId(async (req, res, id) => {
      const input = duplicateMatchDecisionSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await decideDuplicateMatch(db, actor(res), id, input.data, ctx(req));
      res.json({ decision: input.data.decision });
    }),
  );

  router.post(
    "/listings/:id/matches/link",
    withId(async (req, res, id) => {
      const input = matchLinkSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      // Property ids stay internal (SPEC §40.1a): the answer says only that it worked.
      await linkToSameListerProperty(db, actor(res), id, input.data, ctx(req));
      res.json({ linked: true });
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

  // ── Milestone 7d: bulk approve, DLS checks, staff edits, price proposals, settings ──

  router.post(
    "/listings/bulk-approve",
    handle(async (req, res) => {
      // Flag `bulk_approve` (SPEC §32.4, on by default): off, the endpoint answers as if it did not exist.
      if (!isFeatureEnabled("bulk_approve", { user: res.locals.session?.user })) return void res.status(404).json({ error: "not_found" });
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
