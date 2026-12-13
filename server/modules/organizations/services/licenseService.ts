import type { Knex } from "knex";
import { canSubmitWithLicense, DEFAULT_LICENSE_GRACE_DAYS, licenseReminderDue, licenseStatus, todayIn, type LicenseStatus } from "../../../../app/modules/organizations/shared";
import { notify } from "../../../kernel";

/**
 * Office licences (SPEC §3, §26, milestone 7c). The DLS licence belongs to the organization (the office, §3.1); its
 * members inherit the status. Dates are read as `YYYY-MM-DD` text (never JS Dates, which would shift with the
 * server's time zone).
 */

type Db = Knex | Knex.Transaction;

/** The country's grace period for an organization (from its office area; Jordan's otherwise). */
const GRACE_DAYS_SQL = `COALESCE(
  (SELECT co.license_grace_days FROM admin_areas oa JOIN countries co ON co.code = oa.country_code WHERE oa.id = c.office_admin_area_id),
  (SELECT co.license_grace_days FROM countries co WHERE co.code = 'JO'),
  ${DEFAULT_LICENSE_GRACE_DAYS})`;

export interface OrganizationLicense {
  organizationId: number;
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

const toLicense = (row: LicenseRow, today: string): OrganizationLicense => ({
  organizationId: row.id,
  nameAr: row.name_ar,
  nameEn: row.name_en,
  status: licenseStatus(row.expires_on, Number(row.grace_days), today),
});

export async function organizationLicense(db: Db, organizationId: number, today = todayIn()): Promise<OrganizationLicense | null> {
  const row = (await db("organizations as c").where("c.id", organizationId).first(...LICENSE_COLUMNS(db))) as LicenseRow | undefined;
  return row ? toLicense(row, today) : null;
}

/** The licence of the organization the user is an active member of (null for anyone who is not a member). */
export async function agentLicense(db: Db, userId: number, today = todayIn()): Promise<OrganizationLicense | null> {
  const m = await db("organization_members").where({ user_id: userId }).whereNull("removed_at").first("organization_id");
  if (!m) return null;
  return organizationLicense(db, m.organization_id, today);
}

/** Licences of several organizations at once (queues). */
export async function organizationLicenses(db: Db, organizationIds: number[], today = todayIn()): Promise<Map<number, OrganizationLicense>> {
  if (!organizationIds.length) return new Map();
  const rows = (await db("organizations as c").whereIn("c.id", [...new Set(organizationIds)]).select(...LICENSE_COLUMNS(db))) as LicenseRow[];
  return new Map(rows.map((r) => [r.id, toLicense(r, today)]));
}

/**
 * Why a lister can't submit (or resubmit) a listing now (SPEC §3), or null:
 * - `agent_approval_pending`: registered as an agent and not approved yet;
 * - `license_expired`: a member of an organization whose licence is past its grace period.
 * Drafts can always be saved.
 */
export type SubmitBlock = "agent_approval_pending" | "license_expired";

export async function listingSubmitBlock(db: Db, userId: number, today = todayIn()): Promise<{ block: SubmitBlock | null; license: OrganizationLicense | null }> {
  const user = await db("users").where({ id: userId }).first("role", "agent_signup_at");
  if (!user) return { block: null, license: null };
  if (user.role === "owner" && user.agent_signup_at) return { block: "agent_approval_pending", license: null };
  const license = await agentLicense(db, userId, today);
  return { block: license && !canSubmitWithLicense(license.status) ? "license_expired" : null, license };
}

/**
 * Licence reminders (SPEC §26), a step of the 15-minute job (inside its transaction and lock):
 * every 2 days from 7 days before expiry until the grace period ends, one in-app reminder to each
 * active member of the organization (SPEC §3.1); `license_reminded_on` marks the day, so a day never gets two.
 * An approved renewal moves the expiry (and clears the marker), which ends them.
 */
export async function runLicenseReminders(trx: Knex.Transaction, today = todayIn()): Promise<number> {
  const rows = (await trx("organizations as c")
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
    await trx("organizations").where({ id: row.id }).update({ license_reminded_on: today });
    const members = (await trx("organization_members").where({ organization_id: row.id }).whereNull("removed_at").orderBy("user_id").pluck("user_id")) as number[];
    const kind = status.state === "grace" ? "license_grace" : "license_expiring";
    for (const userId of members) {
      await notify(trx, userId, kind, { type: "organization", id: row.id }, {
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
