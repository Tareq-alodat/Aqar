import type { Knex } from "knex";
import { LEGAL_EXTRA_KEYS, missingLegalItems, type CountryLegalSettings } from "../../../app/kernel/shared/companyLegal";
import { recordAudit, type AuditValues } from "./auditService";
import type { Actor } from "./scopeService";

/**
 * The operating company's legal settings per country (SPEC §2.1, §20; milestone 7g), owned by the kernel with
 * `countries`. Only the super_admin edits them, with a required reason; every change writes a full row to the
 * append-only `country_legal_settings_history` and an audit entry (`country_legal_settings_changed`, before/after of
 * the changed fields: company details, recorded as they are). An active country's record must stay complete.
 */

type Db = Knex | Knex.Transaction;

export class LegalSettingsError extends Error {
  constructor(
    readonly code: "forbidden" | "not_found" | "reason_required" | "legal_incomplete" | "no_change",
    readonly missing: string[] = [],
  ) {
    super(code);
  }
}

const COLUMN: Record<Exclude<keyof CountryLegalSettings, "extra">, string> = {
  nameAr: "legal_name_ar",
  nameEn: "legal_name_en",
  commercialRegistrationNumber: "cr_number",
  taxNumber: "tax_number",
  salesTaxRegistered: "sales_tax_registered",
  dlsLicenseNumber: "real_estate_license_number",
};
const SELECT = [...Object.values(COLUMN), "extra"];

function fromRow(r: Record<string, unknown> | undefined): CountryLegalSettings | null {
  if (!r) return null;
  const out: CountryLegalSettings = { extra: {} };
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
  out.nameAr = text(r.legal_name_ar);
  out.nameEn = text(r.legal_name_en);
  out.commercialRegistrationNumber = text(r.cr_number);
  out.taxNumber = text(r.tax_number);
  out.dlsLicenseNumber = text(r.real_estate_license_number);
  if (typeof r.sales_tax_registered === "boolean") out.salesTaxRegistered = r.sales_tax_registered;
  const extra = (r.extra ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(extra)) if (typeof v === "string" && v.trim()) out.extra[k] = v;
  for (const k of Object.keys(out) as Array<keyof CountryLegalSettings>) if (out[k] === undefined) delete out[k];
  return out;
}

const TTL_MS = 60_000;
type CacheStore = { [k: symbol]: Map<string, { at: number; value: CountryLegalSettings | null }> | undefined };
const CACHE = Symbol.for("aqar.kernel.legalSettingsCache");
const cache = () => ((globalThis as CacheStore)[CACHE] ??= new Map());

/** A country's legal record (null when none was saved). Cached for a minute: the footer reads it on every page. */
export async function getLegalSettings(db: Db, code: string): Promise<CountryLegalSettings | null> {
  const key = code.trim().toUpperCase();
  const hit = cache().get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = fromRow(await db("country_legal_settings").where({ country_code: key }).first(SELECT));
  cache().set(key, { at: Date.now(), value });
  return value;
}

/** Tests and the editor: forget the cached records. */
export function clearLegalSettingsCache(): void {
  cache().clear();
}

/** For the production launch guard (SPEC §20): every active country whose record is incomplete, with what is missing. */
export async function activeCountriesLegalProblems(db: Db): Promise<Array<{ code: string; missing: string[] }>> {
  const rows = (await db("countries as c")
    .leftJoin("country_legal_settings as l", "l.country_code", "c.code")
    .where("c.is_active", true)
    .orderBy("c.code")
    .select("c.code", ...SELECT.map((s) => `l.${s}`))) as Array<Record<string, unknown>>;
  const out: Array<{ code: string; missing: string[] }> = [];
  for (const r of rows) {
    const code = String(r.code).trim();
    const missing = missingLegalItems(code, fromRow(r));
    if (missing.length) out.push({ code, missing });
  }
  return out;
}

export interface LegalHistoryEntry {
  id: number;
  record: CountryLegalSettings;
  changedBy: number | null;
  reason: string;
  changedAt: string;
}

/** The record's history, newest first (super_admin). */
export async function legalSettingsHistory(db: Db, actor: Actor, code: string, limit = 50): Promise<LegalHistoryEntry[]> {
  if (actor.role !== "super_admin") throw new LegalSettingsError("forbidden");
  const rows = (await db("country_legal_settings_history")
    .where({ country_code: code })
    .orderBy("id", "desc")
    .limit(limit)
    .select("id", "changed_by", "reason", "changed_at", ...SELECT)) as Array<Record<string, unknown>>;
  return rows.map((r) => ({ id: Number(r.id), record: fromRow(r)!, changedBy: (r.changed_by as number | null) ?? null, reason: String(r.reason), changedAt: (r.changed_at as Date).toISOString() }));
}

const auditable = (r: CountryLegalSettings | null, key: keyof CountryLegalSettings): string | number | boolean | null => {
  if (!r) return null;
  if (key === "extra") return JSON.stringify(r.extra ?? {});
  return (r[key] as string | number | boolean | undefined) ?? null;
};

/**
 * Saves a country's legal record (super_admin, reason required). `input` is the whole record (the screen's form);
 * unknown `extra` keys are dropped. Refused when nothing changes, and for an active country when the record would be
 * incomplete (`legal_incomplete` with the missing items).
 */
export async function updateLegalSettings(
  db: Knex,
  actor: Actor,
  code: string,
  input: CountryLegalSettings,
  reason: string,
  ctx: { ipHash?: string | null } = {},
): Promise<CountryLegalSettings> {
  if (actor.role !== "super_admin") throw new LegalSettingsError("forbidden");
  reason = reason.trim();
  if (!reason) throw new LegalSettingsError("reason_required");
  const result = await db.transaction(async (trx) => {
    const country = await trx("countries").where({ code }).forUpdate().first("code", "is_active", "iso_numeric");
    if (!country) throw new LegalSettingsError("not_found");
    const allowed = LEGAL_EXTRA_KEYS[code] ?? [];
    const next: CountryLegalSettings = { ...input, extra: Object.fromEntries(Object.entries(input.extra ?? {}).filter(([k, v]) => allowed.includes(k) && v.trim())) };
    const current = fromRow(await trx("country_legal_settings").where({ country_code: code }).forUpdate().first(SELECT));
    const missing = missingLegalItems(code, next);
    if (country.is_active && missing.length) throw new LegalSettingsError("legal_incomplete", missing);

    const before: AuditValues = {};
    const after: AuditValues = {};
    for (const key of [...(Object.keys(COLUMN) as Array<keyof CountryLegalSettings>), "extra" as const]) {
      const a = auditable(current, key);
      const b = auditable(next, key);
      if (a !== b) {
        before[key] = a;
        after[key] = b;
      }
    }
    if (!Object.keys(after).length) throw new LegalSettingsError("no_change");

    const row = {
      legal_name_ar: next.nameAr ?? null,
      legal_name_en: next.nameEn ?? null,
      cr_number: next.commercialRegistrationNumber ?? null,
      tax_number: next.taxNumber ?? null,
      sales_tax_registered: next.salesTaxRegistered ?? null,
      real_estate_license_number: next.dlsLicenseNumber ?? null,
      extra: JSON.stringify(next.extra),
    };
    await trx("country_legal_settings")
      .insert({ country_code: code, ...row, updated_by: actor.id, updated_at: trx.fn.now() })
      .onConflict("country_code")
      .merge();
    await trx("country_legal_settings_history").insert({ country_code: code, ...row, changed_by: actor.id, reason });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "country_legal_settings_changed",
      entityType: "country",
      entityId: country.iso_numeric,
      before: { code, ...before },
      after: { code, ...after },
      reason,
      ipHash: ctx.ipHash ?? null,
      publicValues: true,
    });
    return next;
  });
  clearLegalSettingsCache();
  return result;
}
