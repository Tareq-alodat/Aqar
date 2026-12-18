import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { MAX_UPLOAD_BYTES } from "../../../../app/kernel/shared";
import { countrySlugSchema, toCountryCode } from "../../../../app/kernel/shared";
import { assistantExtractSchema, imageKindQuerySchema, reorderSchema, saveStepSchema, submitSchema, typeStepSchema } from "../../../../app/modules/listings/shared";
import { requireAuth } from "../../../kernel";
import { ImageError } from "../../../kernel";
import { listNotifications, markRead, unreadCount } from "../../../kernel";
import { take, type Limiters } from "../../../kernel";
import {
  addImage,
  createDraft,
  deleteDraft,
  deleteImage,
  getDraft,
  listerSupervisorChoice,
  reorderImages,
  saveStep,
  SubmissionError,
  submitDraft,
  type Lister,
  type SubmissionDeps,
} from "../services/submissionService";
import { AssistantError, extractFromText } from "../services/assistantService";
import { DuplicateOfferError } from "../services/offerRules";
import { decideProposal, getProposalForLister, StaffEditError } from "../../moderation";

/**
 * The lister's own listings (submit wizard, SPEC §7). Owner-only: someone
 * else's listing is a 404. Responses may contain the true pin and private
 * address fields of the lister's own listing, so they are never cached.
 */

export interface MyListingsApiDeps extends SubmissionDeps {
  limiters?: Limiters;
}

const ASSISTANT_STATUS: Record<AssistantError["code"], number> = { assistant_off: 404, assistant_daily_limit: 429, assistant_failed: 502 };

const idParam = z.coerce.number().int().positive().max(2_147_483_647);

const notificationsQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) });
/** Either `{ all: true }` or `{ ids: [...] }`. */
const markReadSchema = z.union([
  z.object({ all: z.literal(true) }).strict(),
  z.object({ ids: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).min(1).max(100), all: z.undefined().optional() }).strict(),
]);

const STATUS: Record<SubmissionError["code"], number> = {
  forbidden: 403,
  not_found: 404,
  not_editable: 409,
  submission_rate_limited: 429,
  draft_limit: 409,
  out_of_area: 400,
  too_many_photos: 409,
  too_many_floor_plans: 409,
  incomplete: 400,
  terms_outdated: 409,
  phone_required: 400,
  phone_invalid: 400,
  invalid_order: 400,
  requested_unchanged: 400,
  supervisor_unavailable: 409,
  supervisor_change_used: 409,
  agent_approval_pending: 403,
  license_expired: 403,
  country_inactive: 409,
  country_required: 400,
  organization_country_missing: 409,
  invalid_input: 400,
};

const lister = (res: Response): Lister => {
  const u = res.locals.session!.user;
  return { id: u.id, role: u.role };
};

function fail(res: Response, next: NextFunction, error: unknown) {
  if (error instanceof SubmissionError) {
    if (error.retryAfterS) res.set("Retry-After", String(error.retryAfterS));
    res.status(STATUS[error.code]).json(error.missing ? { error: error.code, missing: error.missing } : { error: error.code });
    return;
  }
  // One active lister per property (SPEC §40.1a): one fixed neutral answer, nothing about the other listing.
  if (error instanceof DuplicateOfferError) {
    res.status(409).json({ error: "listing_duplicate_offer" });
    return;
  }
  if (error instanceof AssistantError) {
    if (error.retryAfterS) res.set("Retry-After", String(error.retryAfterS));
    // Off: the endpoint acts as if it did not exist (SPEC §32).
    res.status(ASSISTANT_STATUS[error.code]).json({ error: error.code === "assistant_off" ? "not_found" : error.code });
    return;
  }
  if (error instanceof StaffEditError) {
    res.status(error.code === "not_found" ? 404 : 409).json({ error: error.code });
    return;
  }
  if (error instanceof ImageError) {
    res.status(error.code === "too_large" ? 413 : 415).json({ error: `image_${error.code}` });
    return;
  }
  next(error);
}

/** One image per request, in memory (≤ 10 MB); the content is checked by sharp, not the declared type. */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0, parts: 1 },
}).single("image");

export function myListingsRouter(deps: MyListingsApiDeps): Router {
  const router = Router();
  router.use("/my", requireAuth, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  const withId = (handler: (req: Request, res: Response, id: number) => Promise<void>) => async (req: Request, res: Response, next: NextFunction) => {
    const id = idParam.safeParse(req.params.id);
    if (!id.success) return void res.status(400).json({ error: "invalid_input" });
    try {
      await handler(req, res, id.data);
    } catch (error) {
      fail(res, next, error);
    }
  };

  router.post("/my/listings", async (req, res, next) => {
    // `country`: an individual's choice (SPEC §7); an office member's listing takes the office's country.
    const { country: rawCountry, ...type } = (req.body ?? {}) as Record<string, unknown>;
    const body = typeStepSchema.safeParse(type);
    const country = countrySlugSchema.optional().safeParse(rawCountry);
    if (!body.success || !country.success) return void res.status(400).json({ error: "invalid_input" });
    try {
      const id = await createDraft(deps, lister(res), country.data ? toCountryCode(country.data) : null, body.data);
      res.status(201).json({ id });
    } catch (error) {
      fail(res, next, error);
    }
  });

  router.get(
    "/my/listings/:id",
    withId(async (_req, res, id) => {
      res.json({ draft: await getDraft(deps.db, lister(res), id) });
    }),
  );

  // ── Price proposals from staff for the lister's published listings (SPEC §9, milestone 7d) ──
  router.get(
    "/my/price-proposals/:id",
    withId(async (_req, res, id) => {
      res.json({ proposal: await getProposalForLister(deps.db, res.locals.session!.user.id, id) });
    }),
  );
  for (const decision of ["accept", "decline"] as const) {
    router.post(
      `/my/price-proposals/:id/${decision}`,
      withId(async (_req, res, id) => {
        await decideProposal(deps.db, res.locals.session!.user.id, id, decision === "accept");
        res.status(204).end();
      }),
    );
  }

  // ── Notifications (in-app; only the signed-in user's own) ───────────────
  router.get("/my/notifications", async (req, res, next) => {
    const q = notificationsQuerySchema.safeParse(req.query);
    if (!q.success) return void res.status(400).json({ error: "invalid_input" });
    try {
      const userId = res.locals.session!.user.id;
      res.json({ ...(await listNotifications(deps.db, userId, q.data.page)), unread: await unreadCount(deps.db, userId) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/my/notifications/read", async (req, res, next) => {
    const body = markReadSchema.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: "invalid_input" });
    try {
      const which = "ids" in body.data && body.data.ids ? body.data.ids : "all";
      const changed = await markRead(deps.db, res.locals.session!.user.id, which);
      res.json({ changed });
    } catch (error) {
      next(error);
    }
  });

  // Supervisors the lister may choose for this listing (SPEC §4.2): name and title only.
  router.get(
    "/my/listings/:id/supervisors",
    withId(async (_req, res, id) => {
      res.json(await listerSupervisorChoice(deps.db, lister(res), id));
    }),
  );

  router.patch(
    "/my/listings/:id",
    withId(async (req, res, id) => {
      const body = saveStepSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "invalid_input" });
      res.json(await saveStep(deps, lister(res), id, body.data));
    }),
  );

  // Listing assistant (SPEC §37.3): suggestions from a pasted ad; nothing is saved until the lister confirms.
  router.post(
    "/my/listings/:id/assistant/extract",
    withId(async (req, res, id) => {
      const body = assistantExtractSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "invalid_input" });
      res.json(await extractFromText({ db: deps.db, ...deps.assistant }, lister(res), id, body.data.text));
    }),
  );

  router.delete(
    "/my/listings/:id",
    withId(async (_req, res, id) => {
      await deleteDraft(deps, lister(res), id);
      res.status(204).end();
    }),
  );

  // Per-user limit before parsing the upload, so a flood costs no memory or image work.
  const uploadLimit = async (_req: Request, res: Response, next: NextFunction) => {
    if (!deps.limiters) return next();
    const r = await take(deps.limiters.uploads, `user:${res.locals.session!.user.id}`);
    if (r.ok) return next();
    res.set("Retry-After", String(r.retryAfterS)).status(429).json({ error: "rate_limited" });
  };

  router.post(
    "/my/listings/:id/images",
    uploadLimit,
    (req, res, next) => {
      upload(req, res, (error: unknown) => {
        if (!error) return next();
        if (error instanceof multer.MulterError) {
          return void res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "image_too_large" : "invalid_input" });
        }
        next(error);
      });
    },
    withId(async (req, res, id) => {
      const kind = imageKindQuerySchema.safeParse(req.query);
      if (!req.file || !kind.success) return void res.status(400).json({ error: "invalid_input" });
      res.status(201).json({ image: await addImage(deps, lister(res), id, req.file.buffer, kind.data.kind) });
    }),
  );

  router.delete(
    "/my/listings/:id/images/:imageId",
    withId(async (req, res, id) => {
      const imageId = idParam.safeParse(req.params.imageId);
      if (!imageId.success) return void res.status(400).json({ error: "invalid_input" });
      await deleteImage(deps, lister(res), id, imageId.data);
      res.status(204).end();
    }),
  );

  router.put(
    "/my/listings/:id/images/order",
    withId(async (req, res, id) => {
      const body = reorderSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "invalid_input" });
      await reorderImages(deps, lister(res), id, body.data.ids);
      res.status(204).end();
    }),
  );

  router.post(
    "/my/listings/:id/submit",
    withId(async (req, res, id) => {
      const body = submitSchema.safeParse(req.body);
      if (!body.success) {
        const terms = body.error.issues.some((i) => i.path[0] === "acceptTerms");
        return void res.status(400).json({ error: terms ? "terms_required" : "invalid_input" });
      }
      await submitDraft(deps, lister(res), id, body.data);
      res.json({ id, status: "pending" });
    }),
  );

  return router;
}
