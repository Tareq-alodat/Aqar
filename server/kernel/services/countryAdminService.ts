import type { Knex } from "knex";
import { callingCode, isPhoneCountry } from "../../../app/kernel/shared/phone";
import { missingLegalItems } from "../../../app/kernel/shared/companyLegal";
import { readStatusHistory, recordAudit, recordStatusChange, type StatusHistoryEntry } from "./auditService";
import { clearActiveCountriesCache } from "./countryService";
import { getLegalSettings } from "./legalSettingsService";
import type { Actor } from "./scopeService";

/**
 * Country activation (SPEC §2.1, milestone 7g): the countries screen (super_admin only), activate / deactivate with a
 * required reason (status history, entity `country`, and an audit entry with the checklist as it stood), and the
 * readiness checklist the server enforces.
 *
 * **Readiness registry.** The kernel owns `countries` and imports no module, so each module registers its own checks
 * (like the notification kinds): geo the boundaries and address fields, moderation the supervisors, deals the
 * commission terms and rules. The kernel checks the currency, phone rules and legal settings itself. An item with no
 * registered check counts as **not met** ("its milestone is not built yet"), and so does an item any of whose checks
 * is unmet.
 */

type Db = Knex | Knex.Transaction;

/** The six items of SPEC §2.1, in order. */
export const READINESS_ITEMS = ["boundaries", "currency_phone", "legal", "commission_rules", "supervisors", "address_fields"] as const;
export type ReadinessItem = (typeof READINESS_ITEMS)[number];

export interface ReadinessResult {
  met: boolean;
  /** Why it is unmet, as an i18n key suffix under `countries.readiness.details.*` (no free text, no values). */
  detail?: string;
  /** Numbers the detail text may show (counts only). */
  count?: number;
}

export interface ReadinessCheck {
  item: ReadinessItem;
  /** Unique per check, e.g. "geo.boundaries". */
  key: string;
  check(db: Db, countryCode: string): Promise<ReadinessResult>;
}

export interface ReadinessItemState {
  item: ReadinessItem;
  met: boolean;
  checks: Array<{ key: string } & ReadinessResult>;
}

// On `globalThis`, like the ports: the build and Vite's dev server each load their own copy of the kernel.
const REGISTRY = Symbol.for("aqar.kernel.readinessChecks");
type Store = { [REGISTRY]?: Map<string, ReadinessCheck> };
const registry = (): Map<string, ReadinessCheck> => ((globalThis as Store)[REGISTRY] ??= new Map());

/** Registers a module's readiness check (in the composition root; tests register them too). Same key = replaced. */
export function registerReadinessCheck(check: ReadinessCheck): void {
  registry().set(check.key, check);
}

/** Tests: the registered checks. */
export function registeredReadinessChecks(): ReadinessCheck[] {
  return [...registry().values()];
}

/** The kernel's own checks: currency and phone rules, legal settings (item 3, with whatever deals adds). */
const KERNEL_CHECKS: ReadinessCheck[] = [
  {
    item: "currency_phone",
    key: "kernel.currency_phone",
    async check(db, code) {
      const c = await db("countries").where({ code }).first("currency", "currency_decimals", "phone_prefix");
      if (!c || !c.currency || c.currency_decimals === null || !c.phone_prefix) return { met: false, detail: "currency_phone_missing" };
      if (!isPhoneCountry(code) || callingCode(code) !== String(c.phone_prefix).trim()) return { met: false, detail: "phone_prefix_mismatch" };
      return { met: true };
    },
  },
  {
    // SPEC §2.1 item 3 lists the sales-tax rate (`countries.sales_tax_rate`, §19.6) next to the legal record.
    item: "legal",
    key: "kernel.sales_tax_rate",
    async check(db, code) {
      const c = await db("countries").where({ code }).first("sales_tax_rate");
      return c && c.sales_tax_rate !== null ? { met: true } : { met: false, detail: "sales_tax_rate_missing" };
    },
  },
  {
    item: "legal",
    key: "kernel.legal_settings",
    async check(db, code) {
      const missing = missingLegalItems(code, await getLegalSettings(db, code));
      return missing.length ? { met: false, detail: "legal_incomplete", count: missing.length } : { met: true };
    },
  },
];

/** The checklist for a country, item by item, in SPEC order. */
export async function countryReadiness(db: Db, code: string): Promise<ReadinessItemState[]> {
  const checks = [...KERNEL_CHECKS, ...registry().values()];
  const results = new Map<ReadinessItem, ReadinessItemState["checks"]>();
  // One after the other: callers may pass a transaction (CLAUDE.md rule 3).
  for (const c of checks) {
    const r = await c.check(db, code);
    const list = results.get(c.item) ?? [];
    list.push({ key: c.key, ...r });
    results.set(c.item, list);
  }
  return READINESS_ITEMS.map((item) => {
    const list = results.get(item) ?? [];
    // No registered check = its milestone is not built yet = not met.
    if (!list.length) return { item, met: false, checks: [{ key: `${item}.not_built`, met: false, detail: "not_built" }] };
    return { item, met: list.every((c) => c.met), checks: list };
  });
}

export class CountryAdminError extends Error {
  constructor(
    readonly code: "forbidden" | "not_found" | "reason_required" | "no_change" | "country_not_ready" | "last_active_country",
    readonly unmet: ReadinessItem[] = [],
  ) {
    super(code);
  }
}

export interface CountryOverview {
  code: string;
  isoNumeric: number;
  nameAr: string;
  nameEn: string;
  currency: string;
  currencyDecimals: number;
  phonePrefix: string;
  /** General sales-tax rate (0.16 = 16 %), null until set (SPEC §19.6). */
  salesTaxRate: number | null;
  isActive: boolean;
  readiness: ReadinessItemState[];
}

const assertSuperAdmin = (actor: Actor) => {
  if (actor.role !== "super_admin") throw new CountryAdminError("forbidden");
};

/** Every country with its status and checklist, active first (super_admin). */
export async function listCountriesWithReadiness(db: Knex, actor: Actor): Promise<CountryOverview[]> {
  assertSuperAdmin(actor);
  const rows = await db("countries")
    .orderBy([{ column: "is_active", order: "desc" }, { column: "code" }])
    .select("code", "iso_numeric", "name_ar", "name_en", "currency", "currency_decimals", "phone_prefix", "sales_tax_rate", "is_active");
  const out: CountryOverview[] = [];
  for (const r of rows) {
    const code = String(r.code).trim();
    out.push({
      code,
      isoNumeric: r.iso_numeric,
      nameAr: r.name_ar,
      nameEn: r.name_en,
      currency: String(r.currency).trim(),
      currencyDecimals: r.currency_decimals,
      phonePrefix: r.phone_prefix,
      salesTaxRate: r.sales_tax_rate === null ? null : Number(r.sales_tax_rate),
      isActive: r.is_active,
      readiness: await countryReadiness(db, code),
    });
  }
  return out;
}

/** The country's numeric id for `audit_log` / `status_history` (ISO 3166-1 numeric), or null if unknown. */
export async function countryEntityId(db: Db, code: string): Promise<number | null> {
  const r = await db("countries").where({ code }).first("iso_numeric");
  return r ? Number(r.iso_numeric) : null;
}

/** The country code of an `entity_id` (audit browser), or null. */
export async function countryCodesByEntityId(db: Db, ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const rows = await db("countries").whereIn("iso_numeric", ids).select("iso_numeric", "code");
  return new Map(rows.map((r) => [Number(r.iso_numeric), String(r.code).trim()]));
}

const checklistForAudit = (items: ReadinessItemState[]): string[] => items.map((i) => `${i.item}:${i.met ? "met" : "unmet"}`);

/**
 * Activates or deactivates a country (super_admin, reason required). Activation is refused while any checklist item is
 * unmet (`country_not_ready` with the items); deactivation is refused when it would leave no active country.
 * Deactivation keeps every row: listings leave the public outputs (they read `countries.is_active`), new drafts and
 * submissions are refused, and back-office work continues.
 */
export async function setCountryActive(db: Knex, actor: Actor, code: string, active: boolean, reason: string, ctx: { ipHash?: string | null } = {}): Promise<CountryOverview> {
  assertSuperAdmin(actor);
  const why = reason.trim();
  if (why.length < 3) throw new CountryAdminError("reason_required");
  await db.transaction(async (trx) => {
    const c = await trx("countries").where({ code }).forUpdate().first("code", "iso_numeric", "is_active");
    if (!c) throw new CountryAdminError("not_found");
    if (c.is_active === active) throw new CountryAdminError("no_change");
    // The checklist as it stood, also for a deactivation (the audit entry keeps it).
    const readiness = await countryReadiness(trx, code);
    if (active) {
      const unmet = readiness.filter((i) => !i.met).map((i) => i.item);
      if (unmet.length) throw new CountryAdminError("country_not_ready", unmet);
    } else {
      // Locks every active row, so two deactivations at once cannot both pass.
      const others = await trx("countries").where({ is_active: true }).whereNot({ code }).forUpdate().select("code");
      if (!others.length) throw new CountryAdminError("last_active_country");
    }
    await trx("countries").where({ code }).update({ is_active: active, updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: "country", entityId: c.iso_numeric, from: c.is_active ? "active" : "inactive", to: active ? "active" : "inactive", actorUserId: actor.id, reason: why });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: active ? "country_activated" : "country_deactivated",
      entityType: "country",
      entityId: c.iso_numeric,
      before: { code, is_active: c.is_active },
      after: { code, is_active: active, checklist: checklistForAudit(readiness) },
      reason: why,
      ipHash: ctx.ipHash ?? null,
    });
  });
  clearActiveCountriesCache();
  const list = await listCountriesWithReadiness(db, actor);
  return list.find((c) => c.code === code)!;
}

/** Status changes of a country, newest first (the countries screen). */
export async function countryStatusHistory(db: Db, actor: Actor, code: string, limit = 20): Promise<StatusHistoryEntry[]> {
  assertSuperAdmin(actor);
  const id = await countryEntityId(db, code);
  if (id === null) throw new CountryAdminError("not_found");
  return readStatusHistory(db, "country", id, limit);
}

/**
 * Sets the country's general sales-tax rate (super_admin, reason required; audited `country_settings_changed` like the
 * other country settings). Read by tax calculation from milestone 9b/11 (SPEC §19.6, §34).
 */
export async function updateSalesTaxRate(db: Knex, actor: Actor, code: string, rate: number, reason: string, ctx: { ipHash?: string | null } = {}): Promise<number> {
  assertSuperAdmin(actor);
  const why = reason.trim();
  if (why.length < 3) throw new CountryAdminError("reason_required");
  return db.transaction(async (trx) => {
    const c = await trx("countries").where({ code }).forUpdate().first("iso_numeric", "sales_tax_rate");
    if (!c) throw new CountryAdminError("not_found");
    const before = c.sales_tax_rate === null ? null : Number(c.sales_tax_rate);
    if (before === rate) throw new CountryAdminError("no_change");
    await trx("countries").where({ code }).update({ sales_tax_rate: rate, updated_at: trx.fn.now() });
    await recordAudit(trx, { actorUserId: actor.id, action: "country_settings_changed", entityType: "country", entityId: c.iso_numeric, before: { code, sales_tax_rate: before }, after: { code, sales_tax_rate: rate }, reason: why, ipHash: ctx.ipHash ?? null });
    return rate;
  });
}

/** The country's tenure values (SPEC §4.1), and their update (super_admin, reason, audited). */
export async function getTenureOptions(db: Db, code: string): Promise<string[]> {
  const r = await db("countries").where({ code }).first("tenure_options");
  return r ? (r.tenure_options as string[]) : [];
}

export async function updateTenureOptions(db: Knex, actor: Actor, code: string, options: string[], reason: string, ctx: { ipHash?: string | null } = {}): Promise<string[]> {
  assertSuperAdmin(actor);
  const why = reason.trim();
  if (why.length < 3) throw new CountryAdminError("reason_required");
  return db.transaction(async (trx) => {
    const c = await trx("countries").where({ code }).forUpdate().first("iso_numeric", "tenure_options");
    if (!c) throw new CountryAdminError("not_found");
    const before = [...(c.tenure_options as string[])].sort();
    const after = [...new Set(options)].sort();
    if (before.join() === after.join()) throw new CountryAdminError("no_change");
    await trx("countries").where({ code }).update({ tenure_options: after, updated_at: trx.fn.now() });
    await recordAudit(trx, { actorUserId: actor.id, action: "country_tenure_options_changed", entityType: "country", entityId: c.iso_numeric, before: { code, tenure_options: before }, after: { code, tenure_options: after }, reason: why, ipHash: ctx.ipHash ?? null });
    return after;
  });
}
