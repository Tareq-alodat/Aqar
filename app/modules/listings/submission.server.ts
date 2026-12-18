import { data, redirect, type AppLoadContext } from "react-router";
import { EDITABLE_LISTING_STATUSES, LISTER_ROLES, TENURE_KINDS, type TenureKind } from "~/kernel/shared";
import { toCountryCode } from "~/kernel/shared";
import type { Locale } from "~/kernel/shared";
import { typeStepSchema, wizardStepSchema, wizardSteps, type WizardStep } from "~/modules/listings/schemas/listingForm";
import { COMMISSION_TERMS_VERSION, isDraftTermsVersion } from "~/modules/deals/shared";
import { env } from "../../../server/kernel";
import { getAreaTree, getCountryAddressFields } from "../../../server/modules/geo";
import { getCountry, getCountrySubmissionInfo, getTenureOptions, listActiveCountries } from "../../../server/kernel";
import { listingCommissionRate } from "../../../server/modules/deals";
import { getIdentifierScheme } from "../../../server/modules/listings/services/identifierService";
import { listingIntakeEnabled } from "../../../server/modules/listings/intakeFlag";
import { assistantStatus } from "../../../server/modules/listings/services/assistantService";
import {
  createDraft,
  draftCountryChoice,
  listerCountryRule,
  getDraft,
  getListerLimits,
  getRequirements,
  getReturnInfo,
  listDrafts,
  maskedProfilePhone,
  SubmissionError,
  type Lister,
} from "../../../server/modules/listings/services/submissionService";
import type { WizardField, WizardIdentifier } from "~/modules/listings/components/form/types";
import { entryCountry, requireUser } from "../../kernel/index.server";

/**
 * Submit wizard pages (SPEC §7). Loaders stay thin over submissionService.
 * Everything here is the signed-in lister's own data: responses are
 * `private, no-store` and not indexed. The phone is only ever sent masked.
 */

export const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

const isLister = (role: string) => (LISTER_ROLES as readonly string[]).includes(role);

function listerFrom(context: AppLoadContext, request: Request): Lister | null {
  const user = requireUser(context, request);
  return isLister(user.role) ? { id: user.id, role: user.role } : null;
}

/** /:lang/listings/new — step 1 plus the lister's drafts and limits. */
export async function loadNewListing(context: AppLoadContext, request: Request) {
  const lister = listerFrom(context, request);
  if (!lister) return data({ forbidden: true as const }, { headers: PRIVATE_HEADERS });
  const { submission } = context.services;
  const [drafts, limits] = await Promise.all([listDrafts(submission.db, lister), getListerLimits(submission, lister)]);
  // The new listing's country (SPEC §7): an office member's comes from the office; an office without a country
  // cannot start one (staff must set it). Everyone else confirms it on the location step, pre-filled from the
  // header's country.
  let country: string;
  try {
    const rule = await listerCountryRule(submission.db, lister);
    country = rule.kind === "fixed" ? rule.code : toCountryCode(await entryCountry(request, context));
  } catch (error) {
    if (error instanceof SubmissionError && error.code === "organization_country_missing") {
      return data({ forbidden: false as const, drafts, limits, stepsTotal: 0, countryMissing: true }, { headers: PRIVATE_HEADERS });
    }
    throw error;
  }
  // "Step 1 of N" (the wizard's own count: eight steps with the intake steps on).
  const stepsTotal = wizardSteps(listingIntakeEnabled({ user: lister, country })).length;
  return data({ forbidden: false as const, drafts, limits, stepsTotal, countryMissing: false }, { headers: PRIVATE_HEADERS });
}

/** Creates a draft from step 1 and continues at the location step. */
export async function createListingAction(context: AppLoadContext, request: Request, locale: Locale) {
  const lister = listerFrom(context, request);
  if (!lister) throw data(null, { status: 403 });
  const form = await request.formData();
  const rent = form.get("rentPeriod");
  const parsed = typeStepSchema.safeParse({
    propertyType: form.get("propertyType"),
    listingType: form.get("listingType"),
    // Without JavaScript the rent-period choice may not be shown yet: default to monthly (editable in the wizard).
    rentPeriod: form.get("listingType") === "rent" ? (typeof rent === "string" && rent ? rent : "monthly") : null,
  });
  if (!parsed.success) return data({ error: "invalid_input" as const }, { status: 400 });
  try {
    // The individual's country starts as the header's country (the remembered choice, else the visitor's region);
    // they confirm or change it as the first field of the location step. An office member's is the office's.
    const id = await createDraft(context.services.submission, lister, toCountryCode(await entryCountry(request, context)), parsed.data);
    return redirect(`/${locale}/listings/${id}/edit?step=location`);
  } catch (error) {
    if (error instanceof SubmissionError && error.code === "organization_country_missing") return data({ error: "organization_country_missing" as const }, { status: 409 });
    if (error instanceof SubmissionError && error.code === "draft_limit") return data({ error: "draft_limit" as const }, { status: 409 });
    if (error instanceof SubmissionError && error.code === "country_inactive") throw data(null, { status: 404 });
    throw error;
  }
}

/** /:lang/listings/:id/edit?step= — the wizard for one of the lister's drafts. */
export async function loadEditListing(context: AppLoadContext, request: Request, locale: Locale, idParam: string | undefined) {
  const lister = listerFrom(context, request);
  if (!lister) throw data(null, { status: 403 });
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw data(null, { status: 404 });
  const stepParam = wizardStepSchema.safeParse(new URL(request.url).searchParams.get("step"));
  const step: WizardStep = stepParam.success ? stepParam.data : "type";

  const { submission } = context.services;
  let draft;
  try {
    draft = await getDraft(submission.db, lister, id);
  } catch (error) {
    if (error instanceof SubmissionError && error.code === "not_found") throw data(null, { status: 404, headers: PRIVATE_HEADERS });
    throw error;
  }

  const code = draft.countryCode;
  const [form, requirements, limits, choice, active] = await Promise.all([
    wizardFormData(submission.db, code, locale),
    getRequirements(submission.db, code),
    getListerLimits(submission, lister),
    draftCountryChoice(submission.db, lister, id),
    listActiveCountries(submission.db),
  ]);
  const info = form.info;

  return data(
    {
      step,
      draft,
      country: form.country,
      address: form.address,
      identifiers: form.identifiers,
      requirements,
      jumpAreas: form.jumpAreas,
      // The country field of the location step (SPEC §7): the countries the lister may pick, or null when it is
      // not a question (an office with one country; a listing already submitted).
      countryOptions: choice ? active.filter((c) => choice.includes(c.code)).map((c) => ({ slug: c.slug, nameAr: c.nameAr, nameEn: c.nameEn })) : null,
      // Masked only: the number itself never reaches the page (CLAUDE.md rule 1).
      maskedPhone: await maskedProfilePhone(submission, lister),
      limits,
      // Returned for changes (SPEC §4.2): the reviewer's reason and the fields to change.
      returned: await getReturnInfo(submission.db, lister, id),
      // The rate the listing will be submitted with (no agreements yet: the country default), shown before submitting (SPEC §19).
      terms: { version: COMMISSION_TERMS_VERSION, draft: isDraftTermsVersion(COMMISSION_TERMS_VERSION), rate: listingCommissionRate(info) },
      styles: form.styles,
      intake: listingIntakeEnabled({ user: lister, country: code }),
      // The listing assistant (SPEC §37.3): offered only while on and under the monthly cost cap; null hides it.
      assistant: (EDITABLE_LISTING_STATUSES as readonly string[]).includes(draft.status) ? await assistantStatus({ db: submission.db }, lister) : null,
    },
    { headers: PRIVATE_HEADERS },
  );
}

/**
 * The form data the wizard's steps need for a country: currency, map centre, typed address fields,
 * identifier schemes (with the DLS parts' widths, defaults and groups), jump-to areas and map styles.
 * Shared by the lister's wizard and staff edits (milestone 7d).
 */
export async function wizardFormData(db: Parameters<typeof getCountry>[0], code: string, locale: Locale) {
  const [country, info, fields, tree] = await Promise.all([getCountry(db, code), getCountrySubmissionInfo(db, code), getCountryAddressFields(db, code), getAreaTree(db, code)]);
  if (!country || !info) throw data(null, { status: 404 });
  const label = (f: { label_ar: string; label_en: string }) => (locale === "ar" ? f.label_ar : f.label_en);
  const address: WizardField[] = fields
    .filter((f) => f.kind === "text" || f.kind === "number")
    .map((f) => ({ key: f.field_key, label: label(f), required: f.is_required, visibility: f.visibility }));
  const identifiers: WizardIdentifier[] = [];
  for (const f of fields.filter((f) => f.kind === "identifier")) {
    const scheme = await getIdentifierScheme(db, f.field_key);
    if (!scheme) continue;
    identifiers.push({
      key: f.field_key,
      label: label(f),
      required: f.is_required,
      parts:
        scheme.parts?.map((p) => ({
          key: p.key,
          label: label(p),
          required: p.required,
          numeric: p.numeric,
          ...(p.width ? { width: p.width } : {}),
          ...(p.default !== undefined ? { def: p.default } : {}),
          ...(p.required_group ? { group: p.required_group } : {}),
        })) ?? null,
    });
  }
  // The tenure values the country offers (SPEC §4.1, set with its address fields), in the fixed order.
  const offered = await getTenureOptions(db, code);
  const tenureOptions: TenureKind[] = TENURE_KINDS.filter((k) => offered.includes(k));
  return {
    info,
    country: { code, currency: info.currency, currencyDecimals: info.currencyDecimals, center: country.center, zoom: country.zoom, tenureOptions },
    address,
    identifiers,
    jumpAreas: tree.areas,
    styles: { dark: env.MAP_STYLE_URL_DARK, light: env.MAP_STYLE_URL_LIGHT },
  };
}

/** /:lang/terms/commission — the text comes from `docs/legal/commission-terms.md` (rendered by the page). */
export function loadCommissionTerms() {
  return { version: COMMISSION_TERMS_VERSION, draft: isDraftTermsVersion(COMMISSION_TERMS_VERSION) };
}
