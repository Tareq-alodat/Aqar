import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button, TextButton, useLocale, useT } from "~/kernel";
import { PhoneField } from "~/kernel/phone";
import { OFFERS_VISIBILITIES, type OffersVisibility } from "~/kernel/shared";
import { ltrIsolate } from "~/kernel/shared";
import { commissionClauseKey } from "~/modules/listings/commissionClause";
import type { DraftView, MissingField, WizardStep } from "~/modules/listings/schemas/listingForm";
import { formatPrice } from "~/kernel";
import { ApiError, listerSupervisors, submitDraft, type SupervisorChoice } from "./api";
import { SubmitBlockNotice } from "./SubmitBlockNotice";
import { IntakeSummary } from "../listing/IntakeSummary";
import { card, selectField, type WizardData } from "./types";

/**
 * Step 5 (SPEC §7): what is still missing, a summary, offers visibility, the
 * phone (masked profile number or a new one — never sent back to the page),
 * the required commission-terms checkbox (§19), and submit → `pending`.
 */
export function StepReview({
  data,
  draft,
  missing,
  intake = false,
  onGo,
  onOffers,
  beforeSubmit,
  onSubmitted,
}: {
  data: WizardData;
  draft: DraftView;
  missing: MissingField[];
  /** The listing-intake steps are on: the summary shows their facts. */
  intake?: boolean;
  onGo: (step: WizardStep) => void;
  onOffers: (v: OffersVisibility) => void;
  beforeSubmit: () => Promise<void>;
  onSubmitted: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [useOther, setUseOther] = useState(!data.maskedPhone);
  const [phone, setPhone] = useState("");
  // The phone may be from any country; its phone country defaults to the listing's market.
  const [phoneCountry, setPhoneCountry] = useState<string>(data.country.code);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverMissing, setServerMissing] = useState<MissingField[] | null>(null);

  // Supervisor choice (SPEC §4.2): loaded for the listing's current area; empty → automatic assignment.
  const [choice, setChoice] = useState<SupervisorChoice | null>(null);
  const [supervisorId, setSupervisorId] = useState("");
  const areaId = draft.location.areaPath.at(-1)?.id ?? null;
  useEffect(() => {
    let live = true;
    listerSupervisors(draft.id)
      .then((c) => {
        if (!live) return;
        setChoice(c);
        setSupervisorId(c.currentId ? String(c.currentId) : "");
      })
      .catch(() => live && setChoice(null));
    return () => {
      live = false;
    };
  }, [draft.id, areaId]);

  const label = (m: MissingField) => {
    if (m.field.startsWith("returned.")) return t("wizard.returned.unchanged", { field: t(`moderation.fields.${m.field.slice("returned.".length)}`) });
    if (m.field.startsWith("address.")) return data.address.find((f) => `address.${f.key}` === m.field)?.label ?? m.field;
    if (m.field.startsWith("identifiers.")) return data.identifiers.find((s) => `identifiers.${s.key}` === m.field)?.label ?? m.field;
    return t(`wizard.review.missingFields.${m.field}`);
  };
  const shownMissing = serverMissing ?? missing;
  const blocked = shownMissing.length > 0 || data.limits.atSubmissionLimit || data.limits.submitBlock !== null;

  const submit = async () => {
    setError(null);
    if (!accepted) return setError(t("wizard.review.errors.terms_required"));
    if (useOther && !phone.trim()) return setError(t("wizard.review.errors.phone_required"));
    setBusy(true);
    try {
      await beforeSubmit();
      await submitDraft(draft.id, {
        acceptTerms: true,
        termsVersion: data.terms.version,
        ...(useOther ? { phone: phone.trim(), phoneCountry } : {}),
        ...(supervisorId ? { supervisorId: Number(supervisorId) } : {}),
      });
      // The number typed here is not kept in the page after submitting.
      setPhone("");
      onSubmitted();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "generic";
      if (e instanceof ApiError && e.missing) setServerMissing(e.missing);
      const known = [
        "terms_required",
        "phone_required",
        "phone_invalid",
        "incomplete",
        "submission_rate_limited",
        "terms_outdated",
        "requested_unchanged",
        "supervisor_unavailable",
        "supervisor_change_used",
        "agent_approval_pending",
        "license_expired",
        "country_inactive",
        "listing_duplicate_offer",
      ];
      setError(t(`wizard.review.errors.${known.includes(code) ? code : "generic"}`, { max: data.limits.submissionsPerDay }));
    } finally {
      setBusy(false);
    }
  };

  const d = draft.details;
  const title = (locale === "ar" ? d.titleAr || d.titleEn : d.titleEn || d.titleAr) || "—";
  const area = draft.location.areaPath.map((a) => (locale === "ar" ? a.nameAr : a.nameEn)).join(" › ") || "—";

  return (
    <div className="flex flex-col gap-5">
      {shownMissing.length > 0 && (
        <section className={`${card} border-error-text`} aria-labelledby="review-missing" role="status">
          <h2 id="review-missing" className="mb-2 font-semibold">
            {t("wizard.review.missing")}
          </h2>
          <ul className="flex flex-col gap-1.5">
            {shownMissing.map((m) => (
              <li key={m.field} className="flex items-center justify-between gap-2 text-sm">
                <span>{label(m)}</span>
                <TextButton onClick={() => onGo(m.step)}>
                  {t("wizard.review.fix")} — {t(`wizard.steps.${m.step}`)}
                </TextButton>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={card} aria-labelledby="review-summary">
        <h2 id="review-summary" className="mb-3 text-lg font-semibold">
          {t("wizard.review.summary")}
        </h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Row k={t("wizard.type.propertyType")} v={`${t(`propertyTypes.${draft.propertyType}`)} · ${t(`listing.types.${draft.listingType}`)}`} />
          <Row k={t("wizard.details.price")} v={d.price === null ? "—" : formatPrice(d.price, data.country.currency, data.country.currencyDecimals, locale)} ltr />
          <Row k={t("wizard.details.title")} v={title} />
          <Row k={t("wizard.location.area")} v={area} />
          <Row k={t("wizard.photos.heading")} v={String(draft.images.length)} />
          {draft.floorPlans.length > 0 && <Row k={t("wizard.floorPlans.heading")} v={String(draft.floorPlans.length)} />}
          {intake && <IntakeSummary intake={draft.intake} currency={data.country.currency} decimals={data.country.currencyDecimals} row={(k, v) => <Row k={k} v={v} />} />}
        </dl>
      </section>

      {choice && (choice.supervisors.length > 0 || choice.currentId) && (
        <section className={card} aria-labelledby="review-supervisor">
          <label id="review-supervisor" htmlFor="review-supervisor-select" className="mb-1 block font-semibold">
            {t("wizard.review.supervisor")}
          </label>
          <p className="mb-2 text-sm text-muted">{t(data.returned ? "wizard.review.supervisorReturned" : "wizard.review.supervisorHint")}</p>
          {choice.canChange ? (
            <select
              id="review-supervisor-select"
              name="supervisorId"
              value={supervisorId}
              onChange={(e) => setSupervisorId(e.target.value)}
              className={`${selectField} sm:max-w-sm`}
            >
              {!data.returned && <option value="">{t("wizard.review.supervisorAuto")}</option>}
              {data.returned && choice.currentId && !choice.supervisors.some((s) => s.id === choice.currentId) && (
                <option value={choice.currentId}>{t("wizard.review.supervisorCurrent")}</option>
              )}
              {choice.supervisors.map((s) => {
                const title = locale === "ar" ? s.titleAr : s.titleEn;
                return (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {title ? ` — ${title}` : ""}
                  </option>
                );
              })}
            </select>
          ) : (
            <p className="text-sm">{t("wizard.review.supervisorKept")}</p>
          )}
        </section>
      )}

      <section className={card} aria-labelledby="review-offers">
        <label id="review-offers" htmlFor="review-offers-select" className="mb-1 block font-semibold">
          {t("wizard.review.offers")}
        </label>
        <p className="mb-2 text-sm text-muted">{t("wizard.review.offersLater")}</p>
        <select id="review-offers-select" defaultValue={draft.offersVisibility} onChange={(e) => onOffers(e.target.value as OffersVisibility)} className={`${selectField} sm:max-w-xs`}>
          {OFFERS_VISIBILITIES.map((v) => (
            <option key={v} value={v}>
              {t(`wizard.review.offerOptions.${v}`)}
            </option>
          ))}
        </select>
      </section>

      <section className={card} aria-labelledby="review-phone">
        <h2 id="review-phone" className="mb-1 font-semibold">
          {t("wizard.review.phone")}
        </h2>
        <p className="mb-3 text-sm text-muted">{t("wizard.review.phoneNote")}</p>
        {data.maskedPhone ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{t("wizard.review.phone")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="phone-choice" checked={!useOther} onChange={() => setUseOther(false)} className="accent-primary" />
              {/* Masked: the number itself never reaches the page (CLAUDE.md rule 1). */}
              <span>
                {t("wizard.review.useProfilePhone", { masked: "" })}
                <bdi dir="ltr" className="font-medium">
                  {data.maskedPhone}
                </bdi>
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="phone-choice" checked={useOther} onChange={() => setUseOther(true)} className="accent-primary" />
              {t("wizard.review.useOtherPhone")}
            </label>
          </fieldset>
        ) : (
          <p className="text-sm">{t("wizard.review.noProfilePhone")}</p>
        )}
        {useOther && (
          <div className="mt-3 sm:max-w-sm">
            <PhoneField
              label={t("wizard.review.newPhone")}
              name="phone"
              defaultCountry={data.country.code}
              value={phone}
              onValueChange={setPhone}
              country={phoneCountry}
              onCountryChange={setPhoneCountry}
            />
          </div>
        )}
      </section>

      <section className={card}>
        <p className="mb-3 text-sm">{t(commissionClauseKey(draft.listingType), { rate: formatRate(data.terms.rate, locale) })}</p>
        <label className="flex items-start gap-2 text-sm">
          <input id="review-accept-terms" name="acceptTerms" type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-1 accent-primary" />
          <span>
            {t("wizard.review.termsBefore")}{" "}
            <Link to={`/${locale}/terms/commission`} target="_blank" className="font-medium text-primary-text underline">
              {t("wizard.review.termsLink")}
            </Link>{" "}
            {t("wizard.review.termsAfter", { version: ltrIsolate(data.terms.version) })}
            {data.terms.draft && <span className="ms-1 text-muted">{t("wizard.review.termsDraft")}</span>}
          </span>
        </label>

        <div className="mt-3">
          <SubmitBlockNotice limits={data.limits} />
        </div>
        {data.limits.atSubmissionLimit && (
          <p className="mt-3 text-sm text-error-text">{t("wizard.limits.submissionLimit", { max: data.limits.submissionsPerDay })}</p>
        )}
        <div aria-live="assertive" className="mt-3 min-h-5 text-sm text-error-text">
          {error}
        </div>
        <Button onClick={() => void submit()} disabled={busy || blocked} className="mt-2 w-full sm:w-auto">
          {busy ? t("wizard.review.submitting") : t("wizard.review.submit")}
        </Button>
      </section>
    </div>
  );
}

function Row({ k, v, ltr }: { k: string; v: ReactNode; ltr?: boolean }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 sm:block sm:border-0">
      <dt className="text-muted">{k}</dt>
      <dd className="font-medium">{ltr ? <bdi>{v}</bdi> : v}</dd>
    </div>
  );
}

/** The rate as a percentage with Western digits in both languages (SPEC §14). */
function formatRate(rate: number, locale: string): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { style: "percent", maximumFractionDigits: 2 }).format(rate);
}
