import type { Knex } from "knex";
import type { OrganizationCountryInput } from "../../../../app/modules/organizations/shared";
import { getCountry, recordAudit, userDirectory, type Actor } from "../../../kernel";
import { getAreaCountry } from "../../geo";
import { OrganizationError, scopedOrganization } from "./membershipService";

type Db = Knex | Knex.Transaction;

/**
 * An organization's countries (SPEC §3.1, §7; owner decisions 2026-12-18): its office area's country plus the extra
 * countries the super_admin approved (`organization_countries`). Its listings are created in these countries: one
 * → members are never asked; several → the member picks one for each listing; none (no office area, no extra
 * country) → members cannot start a listing until staff set one. Never a default country.
 */
export interface OrganizationCountries {
  /** The office area's country, or null when the organization has no office area. */
  office: string | null;
  /** Extra approved countries, oldest first; never the office's own. */
  extra: Array<{ code: string; reason: string; addedAt: string; addedBy: string | null }>;
}

async function officeCountry(db: Db, organizationId: number): Promise<string | null> {
  const row = (await db("organizations").where({ id: organizationId }).first("office_admin_area_id")) as { office_admin_area_id: number | null } | undefined;
  return row?.office_admin_area_id ? await getAreaCountry(db as Knex, row.office_admin_area_id) : null;
}

async function extraRows(db: Db, organizationId: number) {
  return (await db("organization_countries").where({ organization_id: organizationId }).orderBy("added_at").orderBy("id").select("country_code", "reason", "added_at", "added_by")) as Array<{
    country_code: string;
    reason: string;
    added_at: Date;
    added_by: number | null;
  }>;
}

/** The organization's country codes, the office's first: where its listings may be. Empty = no country set. */
export async function organizationCountries(db: Db, organizationId: number): Promise<string[]> {
  const [office, extra] = await Promise.all([officeCountry(db, organizationId), extraRows(db, organizationId)]);
  return [...new Set([...(office ? [office] : []), ...extra.map((r) => r.country_code.trim())])];
}

/** The back-office view (staff in scope). */
export async function organizationCountryDetail(db: Knex, actor: Actor, organizationId: number): Promise<OrganizationCountries> {
  await scopedOrganization(db, actor, organizationId);
  const office = await officeCountry(db, organizationId);
  const rows = (await extraRows(db, organizationId)).filter((r) => r.country_code.trim() !== office);
  const names = await userDirectory().displayNames(db, [...new Set(rows.map((r) => r.added_by).filter((v): v is number => v !== null))]);
  return {
    office,
    extra: rows.map((r) => ({ code: r.country_code.trim(), reason: r.reason, addedAt: r.added_at.toISOString(), addedBy: r.added_by === null ? null : (names.get(r.added_by) ?? null) })),
  };
}

const superAdminOnly = (actor: Actor) => {
  if (actor.role !== "super_admin") throw new OrganizationError("forbidden");
};

/** Approves another country for the organization (super_admin, reason required, audited). */
export async function addOrganizationCountry(trx: Knex.Transaction, actor: Actor, organizationId: number, input: OrganizationCountryInput, ctx: { ipHash?: string | null }): Promise<void> {
  await scopedOrganization(trx, actor, organizationId, true);
  superAdminOnly(actor);
  const code = input.country.toUpperCase();
  if (!(await getCountry(trx, code))) throw new OrganizationError("country_invalid");
  if ((await organizationCountries(trx, organizationId)).includes(code)) throw new OrganizationError("already_country");
  await trx("organization_countries").insert({ organization_id: organizationId, country_code: code, added_by: actor.id, reason: input.reason });
  await recordAudit(trx, {
    actorUserId: actor.id,
    action: "org_country_added",
    entityType: "organization",
    entityId: organizationId,
    after: { country_code: code },
    reason: input.reason,
    ipHash: ctx.ipHash ?? null,
  });
}

/**
 * Withdraws an extra country (super_admin, reason required, audited). The office area's country cannot be removed
 * here (change the office area instead). Listings already in that country stay where they are; only new listings
 * can no longer pick it.
 */
export async function removeOrganizationCountry(trx: Knex.Transaction, actor: Actor, organizationId: number, input: OrganizationCountryInput, ctx: { ipHash?: string | null }): Promise<void> {
  await scopedOrganization(trx, actor, organizationId, true);
  superAdminOnly(actor);
  const code = input.country.toUpperCase();
  const removed = await trx("organization_countries").where({ organization_id: organizationId, country_code: code }).delete();
  if (!removed) throw new OrganizationError("not_country");
  await recordAudit(trx, {
    actorUserId: actor.id,
    action: "org_country_removed",
    entityType: "organization",
    entityId: organizationId,
    before: { country_code: code },
    reason: input.reason,
    ipHash: ctx.ipHash ?? null,
  });
}
