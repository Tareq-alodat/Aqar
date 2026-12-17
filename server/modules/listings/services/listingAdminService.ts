import type { Knex } from "knex";
import { normalizePhone, PUBLIC_DETAIL_STATUSES, type ListingStatus, type Locale } from "../../../../app/kernel/shared";
import { getAreaWithPath } from "../../geo";
import { countryEntityId, recordAudit, type Actor, type AddressValueProbe, type AuditScopeProvider } from "../../../kernel";
import { whereListingInScope } from "./listingScope";

/**
 * The listings module's part of administration (SPEC §8, §9; milestone 7g):
 *
 * - **Contact numbers** (`contact_numbers`, the public fallback when no supervisor is assigned, SPEC §8): the
 *   super_admin lists, adds and edits them per country (global numbers are shown with every country), with a
 *   required reason; audited (`contact_number_created` / `contact_number_changed`; the number itself is recorded as
 *   "[changed]" like every phone). A number is never deleted: it is switched off (`is_active`).
 * - **Basic counts** for the back office (counts by status and the most viewed listings), scope-filtered.
 * - The **address-value probe** for geo's settings screen and the **audit scopes** of listings and their reports.
 */

type Db = Knex | Knex.Transaction;

export class ContactNumberError extends Error {
  constructor(readonly code: "forbidden" | "not_found" | "reason_required" | "no_change" | "phone_invalid" | "target_invalid") {
    super(code);
  }
}

export type ContactScope = "global" | "country" | "admin_area" | "property";

export interface ContactNumberView {
  id: number;
  phone: string;
  whatsapp: boolean;
  label: string | null;
  scope: ContactScope;
  countryCode: string | null;
  adminAreaId: number | null;
  /** The area's path ("Amman › Jubeiha") in the page's language. */
  areaName: string | null;
  /** A listing's own number: the listing id the super_admin entered (stored on its property, SPEC §40.1a). */
  listingId: number | null;
  isActive: boolean;
}

export interface ContactNumberInput {
  phone: string;
  whatsapp: boolean;
  label: string | null;
  scope: ContactScope;
  adminAreaId: number | null;
  listingId: number | null;
  isActive: boolean;
}

const assertSuperAdmin = (actor: Actor) => {
  if (actor.role !== "super_admin") throw new ContactNumberError("forbidden");
};

/** A country's numbers (country-, area- and listing-level) plus the global ones, by scope then id. */
export async function listContactNumbers(db: Knex, actor: Actor, code: string, locale: Locale): Promise<ContactNumberView[]> {
  assertSuperAdmin(actor);
  const rows = await db("contact_numbers as n")
    .leftJoin("properties as p", "p.id", "n.property_id")
    .where((w) =>
      w
        .where("n.scope", "global")
        .orWhere((s) => s.where("n.scope", "country").andWhere("n.country_code", code))
        .orWhere((s) => s.where("n.scope", "admin_area").andWhere("n.country_code", code))
        .orWhere((s) => s.where("n.scope", "property").andWhere("p.country_code", code)),
    )
    .orderByRaw("CASE n.scope WHEN 'global' THEN 0 WHEN 'country' THEN 1 WHEN 'admin_area' THEN 2 ELSE 3 END, n.id")
    .select(
      "n.id",
      "n.phone_number",
      "n.whatsapp",
      "n.label",
      "n.scope",
      "n.country_code",
      "n.admin_area_id",
      "n.is_active",
      // The number is kept on the listing's property (its id is not the listing's, SPEC §40.1a); shown as the listing id.
      db.raw("(SELECT min(l.id) FROM listings l WHERE l.property_id = n.property_id) AS listing_id"),
    );
  const out: ContactNumberView[] = [];
  for (const r of rows) {
    let areaName: string | null = null;
    if (r.admin_area_id !== null) {
      const path = await getAreaWithPath(db, code, r.admin_area_id);
      areaName = path ? path.map((a) => (locale === "ar" ? a.nameAr : a.nameEn)).join(" › ") : null;
    }
    out.push({
      id: r.id,
      phone: r.phone_number,
      whatsapp: r.whatsapp,
      label: r.label,
      scope: r.scope,
      countryCode: r.country_code ? String(r.country_code).trim() : null,
      adminAreaId: r.admin_area_id,
      areaName,
      listingId: r.listing_id,
      isActive: r.is_active,
    });
  }
  return out;
}

/** Checks the target belongs to the country and builds the row (scope columns as the table's CHECK wants them). */
async function rowFor(db: Db, code: string, input: ContactNumberInput) {
  let phone: string;
  try {
    phone = normalizePhone(input.phone, code);
  } catch {
    throw new ContactNumberError("phone_invalid");
  }
  const base = { phone_number: phone, whatsapp: input.whatsapp, label: input.label, scope: input.scope, is_active: input.isActive, country_code: null as string | null, admin_area_id: null as number | null, property_id: null as number | null };
  if (input.scope === "country") base.country_code = code;
  if (input.scope === "admin_area") {
    if (input.adminAreaId === null || !(await getAreaWithPath(db as Knex, code, input.adminAreaId))) throw new ContactNumberError("target_invalid");
    base.country_code = code;
    base.admin_area_id = input.adminAreaId;
  }
  if (input.scope === "property") {
    // The super_admin enters the listing id; the number is stored on that listing's property (SPEC §40.1a).
    const target =
      input.listingId === null
        ? undefined
        : ((await db("listings as l").join("properties as p", "p.id", "l.property_id").where({ "l.id": input.listingId, "p.country_code": code }).first("l.property_id")) as { property_id: number } | undefined);
    if (!target) throw new ContactNumberError("target_invalid");
    base.property_id = target.property_id;
  }
  return base;
}

const auditValues = (r: Record<string, unknown>) => ({
  phone_number: String(r.phone_number),
  whatsapp: Boolean(r.whatsapp),
  label: (r.label as string | null) ?? null,
  scope: String(r.scope),
  admin_area_id: (r.admin_area_id as number | null) ?? null,
  property_id: (r.property_id as number | null) ?? null,
  is_active: Boolean(r.is_active),
});

export async function createContactNumber(db: Knex, actor: Actor, code: string, input: ContactNumberInput, reason: string, ctx: { ipHash?: string | null } = {}): Promise<number> {
  assertSuperAdmin(actor);
  if (!reason.trim()) throw new ContactNumberError("reason_required");
  if (!(await countryEntityId(db, code))) throw new ContactNumberError("not_found");
  return db.transaction(async (trx) => {
    const row = await rowFor(trx, code, input);
    const [{ id }] = await trx("contact_numbers").insert({ ...row, created_by: actor.id }).returning("id");
    await recordAudit(trx, { actorUserId: actor.id, action: "contact_number_created", entityType: "contact_number", entityId: id, after: { country: code, ...auditValues(row) }, reason: reason.trim(), ipHash: ctx.ipHash ?? null });
    return id as number;
  });
}

export async function updateContactNumber(db: Knex, actor: Actor, code: string, id: number, input: ContactNumberInput, reason: string, ctx: { ipHash?: string | null } = {}): Promise<void> {
  assertSuperAdmin(actor);
  if (!reason.trim()) throw new ContactNumberError("reason_required");
  await db.transaction(async (trx) => {
    const cur = await trx("contact_numbers as n").leftJoin("properties as p", "p.id", "n.property_id").where("n.id", id).forUpdate("n").first("n.*", "p.country_code as property_country");
    // Only numbers shown on this country's screen (global ones on every screen).
    const country = cur?.scope === "property" ? cur.property_country : cur?.country_code;
    if (!cur || (cur.scope !== "global" && String(country).trim() !== code)) throw new ContactNumberError("not_found");
    const row = await rowFor(trx, code, input);
    const before = auditValues(cur);
    const after = auditValues(row);
    const changed = (Object.keys(after) as Array<keyof typeof after>).filter((k) => before[k] !== after[k]);
    if (!changed.length) throw new ContactNumberError("no_change");
    await trx("contact_numbers").where({ id }).update(row);
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "contact_number_changed",
      entityType: "contact_number",
      entityId: id,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      reason: reason.trim(),
      ipHash: ctx.ipHash ?? null,
    });
  });
}

// ── Basic counts (SPEC §9 "Analytics (basic in phase 1)") ─────────────────────

export interface ListingCounts {
  byStatus: Array<{ status: ListingStatus; count: number }>;
  topViewed: Array<{ id: number; title: string; status: ListingStatus; viewCount: number }>;
}

/** Counts by status and the most viewed public listings, inside the actor's scope (super_admin: all). No prices. */
export async function listingCounts(db: Knex, actor: Actor, locale: Locale, opts: { country?: string | null; topLimit?: number } = {}): Promise<ListingCounts> {
  const scoped = () => {
    const q = whereListingInScope(db("listings as l").join("properties as p", "p.id", "l.property_id"), actor);
    if (opts.country) q.where("p.country_code", opts.country);
    return q;
  };
  const byStatus = (await scoped().groupBy("l.status").select("l.status", db.raw("count(*)::int AS count"))) as Array<{ status: ListingStatus; count: number }>;
  const top = await scoped()
    .whereIn("l.status", [...PUBLIC_DETAIL_STATUSES])
    .where("l.view_count", ">", 0)
    .orderBy([{ column: "l.view_count", order: "desc" }, { column: "l.id" }])
    .limit(opts.topLimit ?? 10)
    .select("l.id", "l.title_ar", "l.title_en", "l.status", "l.view_count");
  return {
    byStatus: byStatus.sort((a, b) => b.count - a.count),
    topViewed: top.map((r) => ({ id: r.id, title: (locale === "ar" ? (r.title_ar ?? r.title_en) : (r.title_en ?? r.title_ar)) ?? `#${r.id}`, status: r.status, viewCount: r.view_count })),
  };
}

// ── Ports and registries for the kernel ───────────────────────────────────────

export const listingsAddressValueProbe: AddressValueProbe = {
  async countWithValue(db, countryCode, fieldKey) {
    const r = await db("properties").where({ country_code: countryCode }).whereRaw("coalesce(address ->> ?, '') <> ''", [fieldKey]).count({ n: "*" }).first();
    return Number(r?.n ?? 0);
  },
};

/** The audit browser's scope for listings and their reports (a supervisor sees entries for listings in scope). */
export const listingAuditScopes: AuditScopeProvider[] = [
  { entityType: "listing", inScopeIds: (db, actor) => whereListingInScope(db("listings as l").join("properties as p", "p.id", "l.property_id"), actor).select("l.id") },
  {
    entityType: "listing_report",
    inScopeIds: (db, actor) => whereListingInScope(db("listing_reports as r").join("listings as l", "l.id", "r.listing_id").join("properties as p", "p.id", "l.property_id"), actor).select("r.id"),
  },
];
