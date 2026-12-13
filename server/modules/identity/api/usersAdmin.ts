import { Router, type Response } from "express";
import type { Knex } from "knex";
import { idParamSchema } from "../../../../app/kernel/shared";
import { USER_ADMIN_ERROR_STATUS, userSearchSchema, userStatusSchema } from "../../../../app/modules/identity/shared";
import { getStaffAccess, hashIp, requestMeta, type Actor, type Secrets } from "../../../kernel";
import { getUserDetail, searchUsers, setUserStatus, UserAdminError } from "../services/userAdminService";

/**
 * The users part of /api/v1/backoffice (SPEC §9, milestone 7g): `/users` (search), `/users/:id` and
 * `/users/:id/status` (suspend / reactivate, reason required). super_admin only, `private, no-store`. Mounted by the
 * composition root at `/backoffice`; it answers only `/users`.
 */
export interface UsersAdminDeps {
  db: Knex;
  ipHashSecret: Buffer;
  /** Phone search (HMAC); without keys the search ignores phones. */
  phoneSecrets?: () => Secrets;
}

export function usersAdminRouter({ db, ipHashSecret, phoneSecrets }: UsersAdminDeps): Router {
  const router = Router();
  router.use("/users", async (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const user = res.locals.session?.user;
    if (!user) return void res.status(401).json({ error: "unauthenticated" });
    try {
      if ((await getStaffAccess(db, user)) !== "ok" || user.role !== "super_admin") return void res.status(403).json({ error: "forbidden" });
      next();
    } catch (error) {
      next(error);
    }
  });
  const actor = (res: Response): Actor => ({ id: res.locals.session!.user.id, role: res.locals.session!.user.role });
  const fail = (res: Response, error: unknown, next: (e: unknown) => void) => {
    if (error instanceof UserAdminError) return void res.status(USER_ADMIN_ERROR_STATUS[error.code] ?? 400).json({ error: error.code });
    next(error);
  };

  router.get("/users", async (req, res, next) => {
    try {
      const q = userSearchSchema.safeParse(req.query);
      if (!q.success) return void res.status(400).json({ error: "invalid_input" });
      res.json(await searchUsers(db, actor(res), q.data, phoneSecrets));
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.get("/users/:id", async (req, res, next) => {
    try {
      const id = idParamSchema.safeParse(req.params.id);
      if (!id.success) return void res.status(404).json({ error: "not_found" });
      res.json({ user: await getUserDetail(db, actor(res), id.data) });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.post("/users/:id/status", async (req, res, next) => {
    try {
      const id = idParamSchema.safeParse(req.params.id);
      if (!id.success) return void res.status(404).json({ error: "not_found" });
      const body = userStatusSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: body.error.issues.some((i) => i.path[0] === "reason") ? "reason_required" : "invalid_input" });
      res.json({ user: await setUserStatus(db, actor(res), id.data, body.data.status, body.data.reason, { ipHash: hashIp(requestMeta(req).ip, ipHashSecret) }) });
    } catch (error) {
      fail(res, error, next);
    }
  });
  return router;
}
