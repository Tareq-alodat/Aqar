/**
 * Real-estate office licence (SPEC §3, milestone 7c). In Jordan the Department of Lands and
 * Survey (DLS) licence belongs to the office (the `companies` row); agents linked to the company
 * inherit its status. Dates are calendar days in Jordan time (`YYYY-MM-DD`).
 *
 * - `valid`: more than 7 days before expiry.
 * - `expiring`: from 7 days before expiry through the expiry date (reminders every 2 days).
 * - `grace`: after expiry, for the country's grace period (default 15 days): the agent may still
 *   submit listings; the supervisor confirms the renewal before approving them; reminders go on.
 * - `expired`: after the grace period: no new submissions or resubmissions until a renewed
 *   licence is approved; existing listings stay, flagged for the supervisor.
 * - `unknown`: no expiry date recorded (companies from before milestone 7c).
 */

export const LICENSE_REMINDER_DAYS_BEFORE = 7;
export const LICENSE_REMINDER_INTERVAL_DAYS = 2;
export const DEFAULT_LICENSE_GRACE_DAYS = 15;
export const LICENSE_TIME_ZONE = "Asia/Amman";

export const LICENSE_STATES = ["valid", "expiring", "grace", "expired", "unknown"] as const;
export type LicenseState = (typeof LICENSE_STATES)[number];

export interface LicenseStatus {
  state: LicenseState;
  /** Last valid day of the licence (YYYY-MM-DD), when recorded. */
  expiresOn: string | null;
  /** Last day of the grace period (YYYY-MM-DD), when the expiry is recorded. */
  graceUntil: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** `day` plus `n` calendar days (n may be negative). */
export function addDays(day: string, n: number): string {
  if (!DATE.test(day)) throw new Error("expected YYYY-MM-DD");
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Today's date in Jordan (YYYY-MM-DD). */
export function todayIn(timeZone = LICENSE_TIME_ZONE, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The licence state on `today`; `graceDays` is the country's grace period. */
export function licenseStatus(expiresOn: string | null, graceDays: number, today: string): LicenseStatus {
  if (!expiresOn) return { state: "unknown", expiresOn: null, graceUntil: null };
  const graceUntil = addDays(expiresOn, graceDays);
  const state: LicenseState =
    today > graceUntil ? "expired" : today > expiresOn ? "grace" : today >= addDays(expiresOn, -LICENSE_REMINDER_DAYS_BEFORE) ? "expiring" : "valid";
  return { state, expiresOn, graceUntil };
}

/** After the grace period the agent can't submit (or resubmit) listings. */
export const canSubmitWithLicense = (status: LicenseStatus): boolean => status.state !== "expired";

/** In grace or past it: the supervisor confirms the renewal before approving the agent's listings. */
export const needsRenewalConfirmation = (status: LicenseStatus): boolean => status.state === "grace" || status.state === "expired";

/**
 * Whether a reminder is due on `today` (SPEC §26): every 2 days from 7 days before expiry until
 * the end of the grace period; `lastSentOn` is the last reminder's date (null: none yet).
 */
export function licenseReminderDue(status: LicenseStatus, lastSentOn: string | null, today: string): boolean {
  if (!status.expiresOn || !status.graceUntil) return false;
  if (today < addDays(status.expiresOn, -LICENSE_REMINDER_DAYS_BEFORE) || today > status.graceUntil) return false;
  return lastSentOn === null || lastSentOn <= addDays(today, -LICENSE_REMINDER_INTERVAL_DAYS);
}
