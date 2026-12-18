import type { Knex } from "knex";
import { recordAudit } from "./auditService";
import type { Actor } from "./scopeService";

/**
 * Country settings (SPEC §9, milestone 7d), super_admin only and audited: the review deadline (§4.2 B),
 * the licence grace period (§3), the default workload cap for new supervisors, and the DLS check
 * thresholds (§2.4) and the approximate match of the match check (§40.1a). Money settings (commission rules, subscription tiers) come with milestone 10b.
 */

export class SettingsError extends Error {
  constructor(readonly code: "forbidden" | "not_found") {
    super(code);
  }
}

export interface CountrySettings {
  code: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
  reviewDeadlineHours: number;
  licenseGraceDays: number;
  defaultMaxOpenListings: number;
  dlsAreaTolerancePct: number;
  dlsPinDistanceM: number;
  matchSizeTolerancePct: number;
  matchDistanceM: number;
}

/**
 * The country settings this service edits (the kernel's own type: it imports no module). The back office's
 * form schema (moderation, app/modules/moderation/schemas/backoffice.ts `CountrySettingsInput`) must have exactly these
 * keys: checked at compile time in server/modules/moderation/api.ts.
 */
export interface CountrySettingsInput {
  reviewDeadlineHours: number;
  licenseGraceDays: number;
  defaultMaxOpenListings: number;
  dlsAreaTolerancePct: number;
  dlsPinDistanceM: number;
  /** The approximate match (SPEC §40.1a): the size tolerance and the distance. */
  matchSizeTolerancePct: number;
  matchDistanceM: number;
}

const COLUMNS = {
  reviewDeadlineHours: "review_deadline_hours",
  licenseGraceDays: "license_grace_days",
  defaultMaxOpenListings: "default_max_open_listings",
  dlsAreaTolerancePct: "dls_area_tolerance_pct",
  dlsPinDistanceM: "dls_pin_distance_m",
  matchSizeTolerancePct: "match_size_tolerance_pct",
  matchDistanceM: "match_distance_m",
} as const satisfies Record<keyof CountrySettingsInput, string>;

function assertSuperAdmin(actor: Actor) {
  if (actor.role !== "super_admin") throw new SettingsError("forbidden");
}

function toView(r: Record<string, unknown>): CountrySettings {
  return {
    code: String(r.code).trim(),
    nameAr: r.name_ar as string,
    nameEn: r.name_en as string,
    isActive: Boolean(r.is_active),
    reviewDeadlineHours: Number(r.review_deadline_hours),
    licenseGraceDays: Number(r.license_grace_days),
    defaultMaxOpenListings: Number(r.default_max_open_listings),
    dlsAreaTolerancePct: Number(r.dls_area_tolerance_pct),
    dlsPinDistanceM: Number(r.dls_pin_distance_m),
    matchSizeTolerancePct: Number(r.match_size_tolerance_pct),
    matchDistanceM: Number(r.match_distance_m),
  };
}

/** Every country's settings, active countries first. */
export async function listCountrySettings(db: Knex, actor: Actor): Promise<CountrySettings[]> {
  assertSuperAdmin(actor);
  const rows = await db("countries").orderBy([{ column: "is_active", order: "desc" }, { column: "code" }]).select("code", "name_ar", "name_en", "is_active", ...Object.values(COLUMNS));
  return rows.map(toView);
}

/** Updates one country's settings; the audit entry holds the changed values before and after. */
export async function updateCountrySettings(db: Knex, actor: Actor, code: string, input: CountrySettingsInput, ctx: { ipHash?: string | null } = {}): Promise<CountrySettings> {
  assertSuperAdmin(actor);
  return db.transaction(async (trx) => {
    const current = await trx("countries").where({ code }).forUpdate().first("code", "name_ar", "name_en", "is_active", ...Object.values(COLUMNS));
    if (!current) throw new SettingsError("not_found");
    const before = toView(current);
    const update: Record<string, number> = {};
    const changedBefore: Record<string, number> = {};
    const changedAfter: Record<string, number> = {};
    for (const [key, column] of Object.entries(COLUMNS) as Array<[keyof CountrySettingsInput, string]>) {
      if (input[key] !== before[key]) {
        update[column] = input[key];
        changedBefore[column] = before[key];
        changedAfter[column] = input[key];
      }
    }
    if (Object.keys(update).length) {
      await trx("countries").where({ code }).update(update);
      await recordAudit(trx, { actorUserId: actor.id, action: "country_settings_changed", entityType: "country", entityId: null, before: { code, ...changedBefore }, after: { code, ...changedAfter }, ipHash: ctx.ipHash ?? null });
    }
    return toView({ ...current, ...update });
  });
}

/** The approximate match settings of one country (SPEC §40.1a), for the listings module's match function; defaults when unknown. */
export async function countryMatchSettings(db: Knex | Knex.Transaction, code: string): Promise<{ sizeTolerancePct: number; distanceM: number }> {
  const r = (await db("countries").where({ code: code.trim() }).first("match_size_tolerance_pct", "match_distance_m")) as { match_size_tolerance_pct: string; match_distance_m: number } | undefined;
  return { sizeTolerancePct: r ? Number(r.match_size_tolerance_pct) : 5, distanceM: r ? Number(r.match_distance_m) : 30 };
}
