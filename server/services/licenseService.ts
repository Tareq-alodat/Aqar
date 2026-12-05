import type { Knex } from "knex";
import { canSubmitWithLicense, DEFAULT_LICENSE_GRACE_DAYS, licenseReminderDue, licenseStatus, todayIn, type LicenseStatus } from "../../app/shared/license";
import { notify } from "../kernel/services/notificationService";

/**
 * Office licences (SPEC §3, §26, milestone 7c). The DLS licence belongs to the company; its
 * agents inherit the status. Dates are read as `YYYY-MM-DD` text (never JS Dates, which would
 * shift with the server's time zone).
 */

type Db = Knex | Knex.Transaction;

/** The country's grace period for a company (from its office area; Jordan's otherwise). */
const GRACE_DAYS_SQL = `COALESCE(
  (SELECT co.license_grace_days FROM admin_areas oa JOIN countries co ON co.code = oa.country_code WHERE oa.id = c.office_admin_area_id),
  (SELECT co.license_grace_days FROM countries co WHERE co.code = 'JO'),
  ${DEFAULT_LICENSE_GRACE_DAYS})`;

export interface CompanyLicense {
  companyId: number;
  nameAr: string;
  nameEn: string | null;
  status: LicenseStatus;
}

interface LicenseRow {
  id: number;
  name_ar: string;
  name_en: string | null;
  expires_on: string | null;
  reminded_on: string | null;
  grace_days: number;
}

const LICENSE_COLUMNS = (db: Db) => [
  "c.id",
  "c.name_ar",
  "c.name_en",
  db.raw("to_char(c.license_expires_on, 'YYYY-MM-DD') AS expires_on"),
  db.raw("to_char(c.license_reminded_on, 'YYYY-MM-DD') AS reminded_on"),
  db.raw(`${GRACE_DAYS_SQL} AS grace_days`),
];

const toLicense = (row: LicenseRow, today: string): CompanyLicense => ({
  companyId: row.id,
  nameAr: row.name_ar,
  nameEn: row.name_en,
  status: licenseStatus(row.expires_on, Number(row.grace_days), today),
});

export async function companyLicense(db: Db, companyId: number, today = todayIn()): Promise<CompanyLicense | null> {
  const row = (await db("companies as c").where("c.id", companyId).first(...LICENSE_COLUMNS(db))) as LicenseRow | undefined;
  return row ? toLicense(row, today) : null;
}

/** The licence of the agent's company (null for anyone who is not an agent with a company). */
export async function agentLicense(db: Db, userId: number, today = todayIn()): Promise<CompanyLicense | null> {
  const user = await db("users").where({ id: userId }).first("role", "company_id");
  if (!user || user.role !== "agent" || !user.company_id) return null;
  return companyLicense(db, user.company_id, today);
}

/** Licences of several companies at once (queues). */
export async function companyLicenses(db: Db, companyIds: number[], today = todayIn()): Promise<Map<number, CompanyLicense>> {
  if (!companyIds.length) return new Map();
  const rows = (await db("companies as c").whereIn("c.id", [...new Set(companyIds)]).select(...LICENSE_COLUMNS(db))) as LicenseRow[];
  return new Map(rows.map((r) => [r.id, toLicense(r, today)]));
}

/**
 * Why a lister can't submit (or resubmit) a listing now (SPEC §3), or null:
 * - `agent_approval_pending`: registered as an agent and not approved yet;
 * - `license_expired`: an agent whose office licence is past its grace period.
 * Drafts can always be saved.
 */
export type SubmitBlock = "agent_approval_pending" | "license_expired";

export async function listingSubmitBlock(db: Db, userId: number, today = todayIn()): Promise<{ block: SubmitBlock | null; license: CompanyLicense | null }> {
  const user = await db("users").where({ id: userId }).first("role", "agent_signup_at", "company_id");
  if (!user) return { block: null, license: null };
  if (user.role === "owner" && user.agent_signup_at) return { block: "agent_approval_pending", license: null };
  const license = await agentLicense(db, userId, today);
  return { block: license && !canSubmitWithLicense(license.status) ? "license_expired" : null, license };
}

/**
 * Licence reminders (SPEC §26), a step of the 15-minute job (inside its transaction and lock):
 * every 2 days from 7 days before expiry until the grace period ends, one in-app reminder to each
 * active agent of the company; `license_reminded_on` marks the day, so a day never gets two.
 * An approved renewal moves the expiry (and clears the marker), which ends them.
 */
export async function runLicenseReminders(trx: Knex.Transaction, today = todayIn()): Promise<number> {
  const rows = (await trx("companies as c")
    .whereNotNull("c.license_expires_on")
    .whereRaw("c.license_expires_on >= ?::date - ?::int", [today, 180 + 7])
    .whereRaw("c.license_expires_on <= ?::date + 7", [today])
    .orderBy("c.id")
    .forUpdate()
    .skipLocked()
    .select(...LICENSE_COLUMNS(trx))) as LicenseRow[];
  let sent = 0;
  for (const row of rows) {
    const { status } = toLicense(row, today);
    if (!licenseReminderDue(status, row.reminded_on, today)) continue;
    await trx("companies").where({ id: row.id }).update({ license_reminded_on: today });
    const agents = (await trx("users").where({ company_id: row.id, role: "agent", status: "active" }).orderBy("id").pluck("id")) as number[];
    const kind = status.state === "grace" ? "license_grace" : "license_expiring";
    for (const userId of agents) {
      await notify(trx, userId, kind, { type: "company", id: row.id }, {
        companyNameAr: row.name_ar,
        companyNameEn: row.name_en,
        expiresOn: status.expiresOn!,
        graceUntil: status.graceUntil!,
      });
    }
    sent++;
  }
  return sent;
}
