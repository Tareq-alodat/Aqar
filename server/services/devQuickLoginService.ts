import type { Knex } from "knex";
import { DEV_ACCOUNT_DOMAIN, roleRank, type QuickLoginFact, type QuickLoginUser } from "../../app/shared/devQuickLogin";
import { todayIn } from "../../app/shared/license";
import type { Role } from "../../app/shared/constants";
import { recordAudit } from "../kernel/services/auditService";
import type { AuthService, AuthSuccess, RequestMeta } from "../kernel/services/authService";
import { companyLicense } from "./licenseService";
import { supervisorAvailability } from "../kernel/services/scopeService";
import { hashIp } from "../kernel/services/tokenService";

/**
 * Dev quick login (development only, SPEC §20). Lists the seeded `@aqar.test` accounts with a
 * one-line description built from their data (so later seeded roles appear by themselves) and
 * signs in as one of them with a normal session. Only reachable when DEV_QUICK_LOGIN=true outside
 * production: the endpoint is not registered otherwise (server/app/api.ts).
 */

const isDevAccount = (email: string) => email.toLowerCase().endsWith(DEV_ACCOUNT_DOMAIN);

interface UserRow {
  id: number;
  name: string;
  email: string;
  role: Role;
  company_id: number | null;
  must_change_password: boolean;
  agent_signup_at: Date | null;
}

async function factsFor(db: Knex, u: UserRow, today: string): Promise<QuickLoginFact[]> {
  const facts: QuickLoginFact[] = [];
  if (u.role === "super_admin") facts.push({ kind: "all_areas" });

  if (u.role === "supervisor") {
    const profile = await db("supervisor_profiles").where({ user_id: u.id }).first("title_ar", "title_en");
    if (profile) facts.push({ kind: "title", ar: profile.title_ar, en: profile.title_en });
    const scope = (await db("supervisor_scopes as s").join("admin_areas as a", "a.id", "s.admin_area_id").where("s.supervisor_id", u.id).orderBy("a.name_en").select("a.name_ar", "a.name_en")) as Array<{
      name_ar: string;
      name_en: string;
    }>;
    if (scope.length) facts.push({ kind: "scope", ar: scope.map((a) => a.name_ar), en: scope.map((a) => a.name_en) });
    const availability = await supervisorAvailability(db, u.id);
    if (availability.onLeave && availability.leaveUntil) {
      const backup = await db("supervisor_leaves as l")
        .join("users as b", "b.id", "l.backup_supervisor_id")
        .where("l.supervisor_id", u.id)
        .whereNull("l.cancelled_at")
        .whereRaw("?::date BETWEEN l.starts_on AND l.ends_on", [today])
        .first("b.name");
      facts.push({ kind: "on_leave", until: availability.leaveUntil, backup: backup?.name ?? null });
    }
  }

  if (u.role === "agent" && u.company_id) {
    const licence = await companyLicense(db, u.company_id, today);
    if (licence) facts.push({ kind: "company", ar: licence.nameAr, en: licence.nameEn }, { kind: "licence", status: licence.status });
  }

  if (u.role === "agent" || u.role === "owner") {
    const counts = (await db("properties").where({ owner_id: u.id }).groupBy("status").select("status", db.raw("count(*)::int AS n"))) as Array<{ status: string; n: number }>;
    const n = (status: string) => counts.find((c) => c.status === status)?.n ?? 0;
    const listings = { published: n("published"), pending: n("pending"), returned: n("returned"), rejected: n("rejected") };
    if (Object.values(listings).some((v) => v > 0)) facts.push({ kind: "listings", ...listings });
  }

  if (u.role === "owner") {
    if (u.agent_signup_at) facts.push({ kind: "registered_as_agent" });
    const application = await db("agent_applications").where({ user_id: u.id }).orderBy("id", "desc").first("status");
    if (application) facts.push({ kind: "agent_application", status: application.status });
  }

  if (u.must_change_password) facts.push({ kind: "must_change_password" });
  return facts;
}

/**
 * Who is signing in through the quick login. Development: anyone on localhost (all accounts). Staging: the
 * Cloudflare Access email; the super_admin account only for STAGING_ADMIN_EMAILS (docs/deploy/staging.md).
 */
export interface QuickLoginCaller {
  allowSuperAdmin: boolean;
  /** The verified Cloudflare Access email (staging), recorded in the audit entry. */
  accessEmail?: string | null;
}

export const DEVELOPMENT_CALLER: QuickLoginCaller = { allowSuperAdmin: true };

/** Every active seeded account the caller may use, by role (the order of ROLES), then email. */
export async function listQuickLoginUsers(db: Knex, caller: QuickLoginCaller = DEVELOPMENT_CALLER): Promise<QuickLoginUser[]> {
  const rows = (await db("users")
    .where({ status: "active" })
    .modify((q) => {
      if (!caller.allowSuperAdmin) q.whereNot({ role: "super_admin" });
    })
    .whereRaw("lower(email) LIKE ?", [`%${DEV_ACCOUNT_DOMAIN}`])
    .orderBy("email")
    .select("id", "name", "email", "role", "company_id", "must_change_password", "agent_signup_at")) as UserRow[];
  const today = todayIn();
  const users: QuickLoginUser[] = [];
  for (const u of rows) users.push({ id: u.id, name: u.name, email: u.email, role: u.role, facts: await factsFor(db, u, today) });
  return users.sort((a, b) => roleRank(a.role) - roleRank(b.role));
}

export type QuickLoginResult = { ok: true; issued: AuthSuccess["issued"]; session: AuthSuccess["session"] } | { ok: false; error: "not_found" };

/**
 * Signs in as a seeded account. Anything else (another domain, suspended, unknown, or the super_admin for a
 * caller not allowed to use it) is `not_found`. Audited, with the Access email on staging.
 */
export async function quickLogin(
  deps: { db: Knex; auth: AuthService; ipHashSecret: Buffer },
  userId: number,
  meta: RequestMeta,
  caller: QuickLoginCaller = DEVELOPMENT_CALLER,
): Promise<QuickLoginResult> {
  const row = await deps.db("users").where({ id: userId }).first("email", "status", "role");
  if (!row || row.status !== "active" || !isDevAccount(row.email)) return { ok: false, error: "not_found" };
  if (row.role === "super_admin" && !caller.allowSuperAdmin) return { ok: false, error: "not_found" };
  const result = await deps.auth.startDevSession(userId, meta);
  if (!result) return { ok: false, error: "not_found" };
  await recordAudit(deps.db, {
    actorUserId: userId,
    action: "dev_quick_login",
    entityType: "user",
    entityId: userId,
    ipHash: hashIp(meta.ip, deps.ipHashSecret),
    // Staging only: who used the demo account (the verified Cloudflare Access email; a tester, not a buyer or lister).
    reason: caller.accessEmail ? `Cloudflare Access: ${caller.accessEmail}` : null,
  });
  return { ok: true, issued: result.issued, session: result.session };
}

/** Staging quick-login settings (server/kernel/env.ts stagingConfig). */
export interface QuickLoginStaging {
  host: string;
  adminEmails: readonly string[];
}

/**
 * The caller on staging, or null when the quick login must not work for this request: another host, or no
 * verified Cloudflare Access identity. The super_admin only for STAGING_ADMIN_EMAILS (case-insensitive).
 */
export function stagingCaller(staging: QuickLoginStaging, hostname: string, access: { email: string } | undefined | null): QuickLoginCaller | null {
  if (hostname.toLowerCase() !== staging.host || !access?.email) return null;
  const email = access.email.toLowerCase();
  return { allowSuperAdmin: staging.adminEmails.includes(email), accessEmail: email };
}
