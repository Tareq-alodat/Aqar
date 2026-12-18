import { Router, type NextFunction, type Request, type Response } from "express";
import type { Knex } from "knex";
import type { z } from "zod";
import { idParamSchema } from "../../../app/kernel/shared";
import {
  addMemberSchema,
  organizationCountrySchema,
  memberCandidateQuerySchema,
  ORGANIZATION_ERROR_STATUS,
  organizationIssueCodes,
  organizationListQuerySchema,
  removeMemberSchema,
} from "../../../app/modules/organizations/shared";
import { getStaffAccess, hashIp, requestMeta, requireAuth, type Actor } from "../../kernel";
import { addOrganizationCountry, organizationCountryDetail, removeOrganizationCountry } from "./services/organizationCountries";
import { addMember, getMyOrganization, getOrganization, listOrganizations, memberCandidates, OrganizationError, removeMember } from "./services/membershipService";

/**
 * Organizations and their members (SPEC §3.1, milestone 7h).
 * - `/api/v1/backoffice/organizations…`: the "Organization members" screen. Staff only (the super_admin, or a
 *   supervisor with an active profile), `private, no-store`; scope by the organization's office area (out of scope
 *   is 404). Members are added and removed only here and at registration approval.
 * - `/api/v1/my/organization`: the signed-in member's own organization, read-only (names and joining dates only).
 */

export interface OrganizationsBackofficeDeps {
  db: Knex;
  /** Key for the IP hash stored with audit entries. */
  ipHashSecret: Buffer;
}

export function organizationsBackofficeRouter(deps: OrganizationsBackofficeDeps): Router {
  const router = Router();
  const { db } = deps;

  router.use("/backoffice/organizations", async (_req, res, next) => {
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
  router.use("/my/organization", requireAuth, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  const actor = (res: Response): Actor => ({ id: res.locals.session!.user.id, role: res.locals.session!.user.role });
  const ctx = (req: Request) => ({ ipHash: hashIp(requestMeta(req).ip, deps.ipHashSecret) });
  const invalid = (res: Response, error: z.ZodError) => res.status(400).json({ error: "invalid_input", fields: organizationIssueCodes(error) });

  const withId =
    (fn: (req: Request, res: Response, id: number) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      const id = idParamSchema.safeParse(req.params.id);
      if (!id.success) return void res.status(404).json({ error: "not_found" });
      try {
        await fn(req, res, id.data);
      } catch (error) {
        if (error instanceof OrganizationError) return void res.status(ORGANIZATION_ERROR_STATUS[error.code]).json({ error: error.code });
        next(error);
      }
    };

  router.get("/backoffice/organizations", async (req, res, next) => {
    const q = organizationListQuerySchema.safeParse(req.query);
    if (!q.success) return void invalid(res, q.error);
    try {
      res.json(await listOrganizations(db, actor(res), q.data));
    } catch (error) {
      if (error instanceof OrganizationError) return void res.status(ORGANIZATION_ERROR_STATUS[error.code]).json({ error: error.code });
      next(error);
    }
  });

  router.get(
    "/backoffice/organizations/:id",
    withId(async (_req, res, id) => {
      res.json({ organization: await getOrganization(db, actor(res), id) });
    }),
  );

  // An office's countries (SPEC §3.1, §7): staff in scope read them; only the super_admin adds or withdraws one.
  router.get(
    "/backoffice/organizations/:id/countries",
    withId(async (_req, res, id) => {
      res.json({ countries: await organizationCountryDetail(db, actor(res), id) });
    }),
  );
  for (const [path, fn] of [
    ["countries", addOrganizationCountry],
    ["countries/remove", removeOrganizationCountry],
  ] as const) {
    router.post(
      `/backoffice/organizations/:id/${path}`,
      withId(async (req, res, id) => {
        const input = organizationCountrySchema.safeParse(req.body ?? {});
        if (!input.success) return void invalid(res, input.error);
        await db.transaction((trx) => fn(trx, actor(res), id, input.data, ctx(req)));
        res.json({ countries: await organizationCountryDetail(db, actor(res), id) });
      }),
    );
  }

  router.get(
    "/backoffice/organizations/:id/candidates",
    withId(async (req, res, id) => {
      const q = memberCandidateQuerySchema.safeParse(req.query);
      if (!q.success) return void invalid(res, q.error);
      res.json({ candidates: await memberCandidates(db, actor(res), id, q.data.q) });
    }),
  );

  router.post(
    "/backoffice/organizations/:id/members",
    withId(async (req, res, id) => {
      const input = addMemberSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      const { membershipId } = await db.transaction((trx) => addMember(trx, actor(res), id, input.data.userId, ctx(req)));
      res.status(201).json({ membershipId });
    }),
  );

  router.post(
    "/backoffice/organizations/:id/members/remove",
    withId(async (req, res, id) => {
      const input = removeMemberSchema.safeParse(req.body ?? {});
      if (!input.success) return void invalid(res, input.error);
      await removeMember(db, actor(res), id, input.data, ctx(req));
      res.json({ removed: input.data.userId });
    }),
  );

  router.get("/my/organization", async (_req, res, next) => {
    try {
      res.json({ organization: await getMyOrganization(db, res.locals.session!.user.id) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
