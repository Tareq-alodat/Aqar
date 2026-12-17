import type { Knex } from "knex";
import { normalizePhone } from "../../../../app/kernel/shared";
import { SHARING_TERMS_VERSION, type OfficeInput } from "../../../../app/modules/intelligence/shared";
import { decrypt, encrypt, isAreaInScope, recordAudit, whereAreaInScope, type Actor, type Secrets } from "../../../kernel";
import { activeAreaRef, areaRefs } from "../../geo";
import { officeCompaniesInScope, type OfficeCompany } from "../../organizations";
import { ReferenceDealsError } from "./errors";

/**
 * Partner offices (SPEC §28.9): staff only. A supervisor sees and creates only offices whose area is in their scope
 * (`whereAreaInScope` / `isAreaInScope`, descendants included); the super_admin sees all. An office outside the
 * actor's scope is "not found". The contact phone is encrypted at rest and decrypted only for the back-office views.
 */

type Db = Knex | Knex.Transaction;

export interface OfficeView {
  id: number;
  countryCode: string;
  nameAr: string;
  nameEn: string | null;
  organizationId: number | null;
  officeAdminAreaId: number;
  areaNameAr: string;
  areaNameEn: string;
  sharingConsentAt: string | null;
  sharingTermsVersion: string | null;
  createdAt: string;
}

const OFFICE_COLUMNS = ["o.id", "o.country_code", "o.name_ar", "o.name_en", "o.organization_id", "o.office_admin_area_id", "o.sharing_consent_at", "o.sharing_terms_version", "o.created_at"];

async function toViews(db: Db, rows: Array<Record<string, unknown>>): Promise<OfficeView[]> {
  const areas = await areaRefs(
    db,
    rows.map((r) => Number(r.office_admin_area_id)),
  );
  return rows.map((r) => {
    const area = areas.get(Number(r.office_admin_area_id));
    return {
      id: Number(r.id),
      countryCode: String(r.country_code).trim(),
      nameAr: String(r.name_ar),
      nameEn: (r.name_en as string | null) ?? null,
      organizationId: (r.organization_id as number | null) ?? null,
      officeAdminAreaId: Number(r.office_admin_area_id),
      areaNameAr: area?.nameAr ?? "",
      areaNameEn: area?.nameEn ?? "",
      sharingConsentAt: r.sharing_consent_at ? new Date(r.sharing_consent_at as Date).toISOString() : null,
      sharingTermsVersion: (r.sharing_terms_version as string | null) ?? null,
      createdAt: new Date(r.created_at as Date).toISOString(),
    };
  });
}

/** The offices the actor may see, by name. */
export async function listOffices(db: Db, actor: Actor): Promise<OfficeView[]> {
  const q = db("partner_offices as o").select(OFFICE_COLUMNS).orderBy([{ column: "o.name_ar" }, { column: "o.id" }]);
  return toViews(db, await whereAreaInScope(q, actor, "o.office_admin_area_id"));
}

/** One office in the actor's scope, or `not_found`. */
export async function getOffice(db: Db, actor: Actor, id: number): Promise<OfficeView & { contactPhoneEncrypted: string | null }> {
  const q = db("partner_offices as o").where("o.id", id).select([...OFFICE_COLUMNS, "o.contact_phone_encrypted"]);
  const [row] = await whereAreaInScope(q, actor, "o.office_admin_area_id");
  if (!row) throw new ReferenceDealsError("not_found");
  const [view] = await toViews(db, [row]);
  return { ...view!, contactPhoneEncrypted: row.contact_phone_encrypted ?? null };
}

/** The office's contact phone (back office only, staff in scope). */
export function officePhone(encrypted: string | null, secrets: () => Secrets): string | null {
  return encrypted ? decrypt(encrypted, secrets().encryptionKey) : null;
}

/** Registered offices (organizations of 7h, §3.1) the actor may link a partner office to: in scope, not linked yet. */
export async function listLinkableOrganizations(db: Db, actor: Actor): Promise<OfficeCompany[]> {
  const linked = new Set((await db("partner_offices").whereNotNull("organization_id").pluck("organization_id")) as number[]);
  return (await officeCompaniesInScope(db, actor)).filter((c) => !linked.has(c.id));
}

export async function createOffice(db: Knex, actor: Actor, input: OfficeInput, secrets: () => Secrets, ctx: { ipHash: string | null }): Promise<OfficeView> {
  return db.transaction(async (trx) => {
    const area = await activeAreaRef(trx, input.officeAdminAreaId);
    if (!area) throw new ReferenceDealsError("office_area_invalid");
    if (actor.role === "supervisor" && !(await isAreaInScope(trx, actor.id, area.id))) throw new ReferenceDealsError("office_area_invalid");
    if (input.organizationId !== undefined) {
      if (!(await officeCompaniesInScope(trx, actor, [input.organizationId])).length) throw new ReferenceDealsError("organization_unknown");
      if (await trx("partner_offices").where({ organization_id: input.organizationId }).first("id")) throw new ReferenceDealsError("organization_taken");
    }
    let phoneEncrypted: string | null = null;
    if (input.contactPhone) {
      let e164: string;
      try {
        e164 = normalizePhone(input.contactPhone, input.phoneCountry);
      } catch {
        throw new ReferenceDealsError("phone_invalid");
      }
      phoneEncrypted = encrypt(e164, secrets().encryptionKey);
    }
    const [row] = await trx("partner_offices")
      .insert({
        country_code: area.countryCode,
        name_ar: input.nameAr,
        name_en: input.nameEn ?? null,
        organization_id: input.organizationId ?? null,
        office_admin_area_id: area.id,
        contact_phone_encrypted: phoneEncrypted,
        // Noon in Jordan on the day the office signed, so the date reads the same in every time zone.
        sharing_consent_at: input.sharingConsentOn ? `${input.sharingConsentOn}T12:00:00+03:00` : null,
        sharing_terms_version: input.sharingConsentOn ? SHARING_TERMS_VERSION : null,
        created_by: actor.id,
      })
      .returning("id");
    const id = Number(row.id);
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "reference_office_created",
      entityType: "partner_office",
      entityId: id,
      after: { office_admin_area_id: area.id, organization_id: input.organizationId ?? null, sharing_terms_version: input.sharingConsentOn ? SHARING_TERMS_VERSION : null },
      ipHash: ctx.ipHash,
    });
    return getOffice(trx, actor, id);
  });
}
