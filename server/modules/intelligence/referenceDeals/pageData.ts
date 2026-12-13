import type { Knex } from "knex";
import { getCountry, type Actor, type Secrets } from "../../../kernel";
import { listAreaOptions, listGovernorates, type AreaOption } from "../../geo";
import { buildFormDocx, buildTemplateXlsx, type Translate } from "./documents";
import { issueFormNumber } from "./batchService";
import { getOffice, officePhone } from "./officeService";

/**
 * What the reference-deal pages and downloads need (SPEC §28.9), so the route loaders stay thin. Staff only; the
 * callers have checked `requireStaff` and the flag.
 */

/** The market of the reference deals (phase 1: Jordan). */
export const REFERENCE_COUNTRY = "JO";

/** Every active area of the market (the deal form's area picker, grouped by governorate in the page). */
export async function referenceAreaOptions(db: Knex): Promise<AreaOption[]> {
  return listAreaOptions(db, REFERENCE_COUNTRY);
}

/**
 * The printable Word form: takes the next form number (audited), fills the cover page with the office (in the
 * actor's scope) and the period, one page per deal.
 */
export async function referenceFormDownload(
  db: Knex,
  actor: Actor,
  q: { officeId?: number; periodFrom?: string; periodTo?: string; deals: number; lang: "ar" | "en" },
  t: Translate,
  secrets: () => Secrets,
  ctx: { ipHash: string | null },
): Promise<{ formNumber: string; data: Buffer }> {
  const office = q.officeId === undefined ? null : await getOffice(db, actor, q.officeId);
  const country = office?.countryCode ?? REFERENCE_COUNTRY;
  const [governorates, info] = await Promise.all([listGovernorates(db, country), getCountry(db, country)]);
  const formNumber = await issueFormNumber(db, actor, office?.id ?? null, ctx);
  const ar = q.lang === "ar";
  const data = await buildFormDocx(
    {
      lang: q.lang,
      formNumber,
      deals: q.deals,
      office: office
        ? { nameAr: office.nameAr, nameEn: office.nameEn, areaName: ar ? office.areaNameAr : office.areaNameEn || office.areaNameAr, phone: officePhone(office.contactPhoneEncrypted, secrets) }
        : null,
      periodFrom: q.periodFrom ?? null,
      periodTo: q.periodTo ?? null,
      governorates: governorates.map((g) => (ar ? g.nameAr : g.nameEn || g.nameAr)),
      currency: info?.currency ?? "",
      terms: [1, 2, 3, 4, 5].map((n) => t(`referenceDeals.form.terms.t${n}`)),
    },
    t,
  );
  return { formNumber, data };
}

/** The Excel template in the page's language (no form number: the batch carries it). */
export async function referenceTemplateDownload(db: Knex, lang: "ar" | "en", t: Translate): Promise<Buffer> {
  const governorates = await listGovernorates(db, REFERENCE_COUNTRY);
  return buildTemplateXlsx({ lang, governorates: governorates.map((g) => (lang === "ar" ? g.nameAr : g.nameEn || g.nameAr)) }, t);
}
