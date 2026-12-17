import { Router, type NextFunction, type Response } from "express";
import type { Knex } from "knex";
import { auditFiltersSchema, countryActivationSchema, type AuditFiltersInput, countryCodeParamSchema, legalExtraFromForm, legalSettingsFormSchema, salesTaxRateFormSchema, type LegalSettingsForm } from "../../../app/kernel/shared/schemas/admin";
import type { CountryLegalSettings } from "../../../app/kernel/shared/companyLegal";
import { hashIp } from "../services/tokenService";
import { requestMeta } from "../middleware/authenticate";
import { getStaffAccess, type Actor } from "../services/scopeService";
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, type AuditAction, type AuditEntityType } from "../services/auditService";
import { AuditBrowserError, listAuditEntries, type AuditFilters } from "../services/auditBrowserService";
import { CountryAdminError, countryStatusHistory, listCountriesWithReadiness, setCountryActive, updateSalesTaxRate } from "../services/countryAdminService";
import { LegalSettingsError, getLegalSettings, legalSettingsHistory, updateLegalSettings } from "../services/legalSettingsService";
import { FeatureFlagError, listFeatureFlags, setFeatureFlag, setKillSwitch } from "../services/featureFlagService";
import { featureFlagChangeSchema, killSwitchChangeSchema } from "../../../app/kernel/shared/featureFlags";

/**
 * The kernel's part of /api/v1/backoffice (SPEC §2.1, §9; milestone 7g): the countries screen (status, readiness
 * checklist, activate / deactivate, legal settings with history; super_admin) and the audit-log browser (super_admin:
 * everything; a supervisor: their scope and their own actions), and the feature flags (SPEC §32, milestone 7f-flags;
 * super_admin). Mounted at `/backoffice` before the module routers; it answers only `/countries`, `/audit` and
 * `/flags`. Always `private, no-store`.
 */

export interface AdminApiDeps {
  db: Knex;
  ipHashSecret: Buffer;
}

/** HTTP status per error code (the codes are the JSON `error`). */
export const ADMIN_ERROR_STATUS: Record<string, number> = {
  forbidden: 403,
  not_found: 404,
  reason_required: 400,
  no_change: 409,
  country_not_ready: 409,
  last_active_country: 409,
  legal_incomplete: 409,
  unknown_flag: 400,
  invalid_input: 400,
};

/** The form → the service's record (percent → fraction, "true"/"false" → boolean, empty → absent). */
export function legalRecordFromForm(code: string, form: LegalSettingsForm, raw: Record<string, unknown>): CountryLegalSettings {
  const out: CountryLegalSettings = { extra: legalExtraFromForm(code, raw) };
  if (form.nameAr) out.nameAr = form.nameAr;
  if (form.nameEn) out.nameEn = form.nameEn;
  if (form.commercialRegistrationNumber) out.commercialRegistrationNumber = form.commercialRegistrationNumber;
  if (form.taxNumber) out.taxNumber = form.taxNumber;
  if (form.salesTaxRegistered) out.salesTaxRegistered = form.salesTaxRegistered === "true";
  if (form.dlsLicenseNumber) out.dlsLicenseNumber = form.dlsLicenseNumber;
  return out;
}

/** 16 (percent, as typed) → 0.16 (stored), to four decimals. */
export const pctToRate = (pct: number): number => Math.round(pct * 100) / 10_000;

/** Parsed filters → the service's (null: an action or entity type the kernel does not know). */
export function toAuditFilters(f: AuditFiltersInput): AuditFilters | null {
  if (f.action && !(AUDIT_ACTIONS as readonly string[]).includes(f.action)) return null;
  if (f.entityType && !(AUDIT_ENTITY_TYPES as readonly string[]).includes(f.entityType)) return null;
  const out: AuditFilters = {};
  if (f.action) out.action = f.action as AuditAction;
  if (f.entityType) out.entityType = f.entityType as AuditEntityType;
  if (f.entityId !== null) out.entityId = f.entityId;
  if (f.actorId !== null) out.actorId = f.actorId;
  if (f.from) out.from = f.from;
  if (f.to) out.to = f.to;
  if (f.page !== null) out.page = f.page;
  return out;
}

export function adminRouter({ db, ipHashSecret }: AdminApiDeps): Router {
  const router = Router();
  const actor = (res: Response): Actor => ({ id: res.locals.session!.user.id, role: res.locals.session!.user.role });

  const gate = (roles: Array<Actor["role"]>) => async (_req: unknown, res: Response, next: NextFunction) => {
    res.set("Cache-Control", "private, no-store");
    const user = res.locals.session?.user;
    if (!user) return void res.status(401).json({ error: "unauthenticated" });
    try {
      if ((await getStaffAccess(db, user)) !== "ok" || !roles.includes(user.role)) return void res.status(403).json({ error: "forbidden" });
      next();
    } catch (error) {
      next(error);
    }
  };
  router.use("/countries", gate(["super_admin"]));
  router.use("/audit", gate(["super_admin", "supervisor"]));
  router.use("/flags", gate(["super_admin"]));

  const fail = (res: Response, error: unknown, next: NextFunction) => {
    if (error instanceof CountryAdminError) return void res.status(ADMIN_ERROR_STATUS[error.code] ?? 400).json({ error: error.code, ...(error.unmet.length ? { items: error.unmet } : {}) });
    if (error instanceof LegalSettingsError) return void res.status(ADMIN_ERROR_STATUS[error.code] ?? 400).json({ error: error.code, ...(error.missing.length ? { missing: error.missing } : {}) });
    if (error instanceof AuditBrowserError) return void res.status(403).json({ error: error.code });
    if (error instanceof FeatureFlagError) return void res.status(ADMIN_ERROR_STATUS[error.code] ?? 400).json({ error: error.code });
    next(error);
  };
  const ctx = (req: Parameters<typeof requestMeta>[0]) => ({ ipHash: hashIp(requestMeta(req).ip, ipHashSecret) });

  router.get("/countries", async (_req, res, next) => {
    try {
      res.json({ countries: await listCountriesWithReadiness(db, actor(res)) });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.get("/countries/:code", async (req, res, next) => {
    try {
      const code = countryCodeParamSchema.safeParse(req.params.code);
      if (!code.success) return void res.status(404).json({ error: "not_found" });
      const country = (await listCountriesWithReadiness(db, actor(res))).find((c) => c.code === code.data);
      if (!country) return void res.status(404).json({ error: "not_found" });
      res.json({
        country,
        legal: await getLegalSettings(db, code.data),
        legalHistory: await legalSettingsHistory(db, actor(res), code.data),
        statusHistory: await countryStatusHistory(db, actor(res), code.data),
      });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.post("/countries/:code/activation", async (req, res, next) => {
    try {
      const code = countryCodeParamSchema.safeParse(req.params.code);
      if (!code.success) return void res.status(404).json({ error: "not_found" });
      const body = countryActivationSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: body.error.issues.some((i) => i.path[0] === "reason") ? "reason_required" : "invalid_input" });
      res.json({ country: await setCountryActive(db, actor(res), code.data, body.data.active, body.data.reason, ctx(req)) });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.put("/countries/:code/legal", async (req, res, next) => {
    try {
      const code = countryCodeParamSchema.safeParse(req.params.code);
      if (!code.success) return void res.status(404).json({ error: "not_found" });
      const raw = (req.body ?? {}) as Record<string, unknown>;
      const body = legalSettingsFormSchema.safeParse(raw);
      if (!body.success) return void res.status(400).json({ error: "invalid_input", fields: body.error.issues.map((i) => String(i.path[0])) });
      const legal = await updateLegalSettings(db, actor(res), code.data, legalRecordFromForm(code.data, body.data, raw), body.data.reason, ctx(req));
      res.json({ legal });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.put("/countries/:code/sales-tax", async (req, res, next) => {
    try {
      const code = countryCodeParamSchema.safeParse(req.params.code);
      if (!code.success) return void res.status(404).json({ error: "not_found" });
      const body = salesTaxRateFormSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: body.error.issues.some((i) => i.path[0] === "reason") ? "reason_required" : "invalid_input" });
      res.json({ salesTaxRate: await updateSalesTaxRate(db, actor(res), code.data, pctToRate(body.data.salesTaxRatePct), body.data.reason, ctx(req)) });
    } catch (error) {
      fail(res, error, next);
    }
  });

  // ── Feature flags (SPEC §32): the registry with its values; set / clear a value; the kill switch ──
  const flagInputError = (issues: Array<{ path: PropertyKey[]; message: string }>) =>
    issues.some((i) => i.path[0] === "reason") ? "reason_required" : issues.some((i) => i.path[0] === "key" && i.message === "unknown_flag") ? "unknown_flag" : "invalid_input";

  router.get("/flags", async (_req, res, next) => {
    try {
      res.json({ flags: await listFeatureFlags(db, actor(res)) });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.post("/flags", async (req, res, next) => {
    try {
      const body = featureFlagChangeSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: flagInputError(body.error.issues) });
      const { reason, ...change } = body.data;
      await setFeatureFlag(db, actor(res), change, reason, ctx(req));
      res.json({ flag: (await listFeatureFlags(db, actor(res))).find((f) => f.key === change.key) });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.post("/flags/kill-switch", async (req, res, next) => {
    try {
      const body = killSwitchChangeSchema.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: flagInputError(body.error.issues) });
      await setKillSwitch(db, actor(res), body.data.key, body.data.on, body.data.reason, ctx(req));
      res.json({ flag: (await listFeatureFlags(db, actor(res))).find((f) => f.key === body.data.key) });
    } catch (error) {
      fail(res, error, next);
    }
  });

  router.get("/audit", async (req, res, next) => {
    try {
      const q = auditFiltersSchema.safeParse(req.query);
      if (!q.success) return void res.status(400).json({ error: "invalid_input" });
      const filters = toAuditFilters(q.data);
      if (!filters) return void res.status(400).json({ error: "invalid_input" });
      res.json(await listAuditEntries(db, actor(res), filters));
    } catch (error) {
      fail(res, error, next);
    }
  });

  return router;
}
