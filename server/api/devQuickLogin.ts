import { Router } from "express";
import type { Knex } from "knex";
import { z } from "zod";
import { DEV_QUICK_LOGIN_PATH } from "../../app/shared/devQuickLogin";
import { requestMeta, setSessionCookies } from "../kernel/middleware/authenticate";
import { rateLimit } from "../kernel/middleware/rateLimit";
import type { AuthCookies } from "../kernel/services/authCookies";
import type { AuthService } from "../kernel/services/authService";
import { quickLogin, stagingCaller, type QuickLoginStaging } from "../services/devQuickLoginService";
import type { RateLimiterMemory } from "rate-limiter-flexible";

/**
 * POST /api/v1/dev/quick-login — development only (SPEC §20). Registered by createApiRouter
 * only when the dev quick login is enabled (NODE_ENV not production AND DEV_QUICK_LOGIN=true);
 * otherwise the path does not exist (404). Seeded @aqar.test accounts only; rate limited; audited.
 */
export interface DevQuickLoginDeps {
  db: Knex;
  auth: AuthService;
  cookies: AuthCookies;
  ipHashSecret: Buffer;
  limiter: RateLimiterMemory;
  /** Staging: the host it must be called on, and the emails that may use the super_admin (with the Access email). */
  staging?: QuickLoginStaging;
}

const bodySchema = z.object({ userId: z.number().int().positive() });

export function devQuickLoginRouter(deps: DevQuickLoginDeps): Router {
  const router = Router();
  router.post(DEV_QUICK_LOGIN_PATH, rateLimit(deps.limiter), async (req, res, next) => {
    try {
      const input = bodySchema.safeParse(req.body ?? {});
      if (!input.success) {
        res.status(400).json({ error: "invalid_input" });
        return;
      }
      // Staging: only on the staging host, with a verified Access identity (the gate in front sets it).
      const caller = deps.staging ? stagingCaller(deps.staging, req.hostname, res.locals.access) : undefined;
      if (deps.staging && !caller) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      const result = await quickLogin(deps, input.data.userId, requestMeta(req), caller ?? undefined);
      if (!result.ok) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      setSessionCookies(res, deps.cookies, result.issued);
      const u = result.session.user;
      res.json({ user: { id: u.id, name: u.name, role: u.role } });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
