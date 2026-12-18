import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useRevalidator, useSearchParams } from "react-router";
import { Button, Notice, useLocale, useT, TextButton } from "~/kernel";
import { listingPath } from "~/modules/listings/listingUrl";
import { EDITABLE_LISTING_STATUSES, RETURN_FIELDS } from "~/kernel/shared";
import { INTAKE_STEPS, intakeStepIssues, type IntakeCheckInput, type IntakeIssues, type IntakeStepInput, type IntakeView } from "~/modules/listings/schemas/intake";
import { missingForSubmit, WIZARD_STEPS, wizardStepSchema, wizardSteps, type DetailsStep, type DraftView, type MissingField, type WizardStep } from "~/modules/listings/schemas/listingForm";
import { ASSISTANT_FIELD_DEFS, type AssistantProposal } from "~/modules/listings/schemas/assistant";
import { deleteDraft } from "./api";
import { AssistantFilled, AssistantPaste, AssistantSuggestions } from "./AssistantPanel";
import { StepDetails } from "./StepDetails";
import { SpecsIntake, StepFinishes, StepOwnership, StepPayment } from "./StepIntake";
import { StepLocation } from "./StepLocation";
import { FloorPlans } from "./FloorPlans";
import { StepPhotos } from "./StepPhotos";
import { StepReview } from "./StepReview";
import { TypeChoices } from "./StepType";
import { card, primaryButton, secondaryButton, type WizardData } from "./types";
import { useDraftSaver, type SaveStatus } from "./useDraftSaver";

/** Which wizard step shows an intake field (server errors and missing fields name the field). */
const INTAKE_FIELD_STEP: Record<string, WizardStep> = {
  areaBasis: "details",
  landAreaBasis: "details",
  constructionStatus: "details",
  expectedDeliveryDate: "details",
  ownershipStatus: "ownership",
  sharedFraction: "ownership",
  sharedFractionNumerator: "ownership",
  sharedFractionDenominator: "ownership",
  sharedCoOwnersCount: "ownership",
  priceState: "ownership",
  registrationFeeExempt: "ownership",
  listerType: "ownership",
  paymentPlan: "payment",
};
const intakeFieldStep = (field: string): WizardStep => INTAKE_FIELD_STEP[field.split(".")[0]!] ?? "finishes";

const EMPTY_PLAN: NonNullable<IntakeView["paymentPlan"]> = { downPayment: null, monthlyInstallment: null, installmentMonths: null, deliveryLinkedBalancePct: null };
const EMPTY_FINISHES: NonNullable<IntakeView["finishes"]> = {
  fixtureBrand: null,
  mixerOrigin: null,
  securityDoorType: null,
  furnitureBrand: null,
  furnitureHasWarranty: null,
  homeSystemsQualityIndex: null,
  finishesNotes: null,
};

const checkInputOf = (d: DraftView): IntakeCheckInput => ({
  propertyType: d.propertyType,
  listingType: d.listingType,
  price: d.details.price,
  areaSqm: d.details.areaSqm,
  landAreaSqm: d.details.landAreaSqm,
  intake: d.intake,
});

/**
 * Submit wizard (SPEC §7): the steps in the URL (`?step=`), autosaved as the lister types. Drafts can be left at
 * any point and resumed. With the listing-intake flag on (phase 1) it has eight steps: type, location & parcel,
 * details, ownership & price, payment plan, finishes, photos, review; each step's values are checked with Zod
 * before the lister moves on (going back is always allowed).
 *
 * With the listing assistant on (SPEC §37.3, intake phase 2) the details step also takes a pasted ad. What the
 * assistant read becomes suggestions on the step that shows each field; a value is filled only when the lister
 * confirms it (saved like a typed value, with the same checks), and the lister cannot move on from a step while
 * its suggestions are still open. Confirmed fields are marked on the review step.
 */
export function Wizard({ data }: { data: WizardData }) {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const [params, setParams] = useSearchParams();
  const steps = wizardSteps(data.intake);
  const asked = wizardStepSchema.safeParse(params.get("step")).data ?? data.step;
  const step: WizardStep = steps.includes(asked) ? asked : asked === "ownership" || asked === "payment" || asked === "finishes" ? "details" : "type";
  const saver = useDraftSaver(data.draft);
  const { draft } = saver;
  const decimals = data.country.currencyDecimals;
  // With the intake steps on, the price is asked on the ownership & price step.
  const uiStep = useCallback((s: WizardStep, field: string): WizardStep => (data.intake && s === "details" && field === "price" ? "ownership" : s), [data.intake]);
  const missing: MissingField[] = missingForSubmit(draft, data.requirements).map((m) => ({ ...m, step: uiStep(m.step, m.field) }));
  const index = steps.indexOf(step);

  // The lister changed the listing's country on the location step (SPEC §7): reload the page data for the new
  // country (its areas, map centre, address fields, identifiers and currency). The location step remounts on it.
  const countryChanged = draft.countryCode.trim() !== data.country.code.trim();
  useEffect(() => {
    if (countryChanged && revalidator.state === "idle") void revalidator.revalidate();
  }, [countryChanged, revalidator]);

  // Live values for the step checks: what the lister typed, ahead of the autosave. Reset from the saved draft
  // when the type or listing type changes (the server clears facts the new type cannot have).
  const typeKey = `${draft.propertyType}/${draft.listingType}`;
  const [live, setLive] = useState<IntakeCheckInput>(() => checkInputOf(data.draft));
  const [liveKey, setLiveKey] = useState(typeKey);
  if (liveKey !== typeKey) {
    setLiveKey(typeKey);
    setLive(checkInputOf(draft));
  }
  const checked: IntakeCheckInput = { ...live, intake: { ...live.intake, previousAskingPrice: draft.intake.previousAskingPrice } };

  // Typed values that are not numbers (kept in the step, not saved), per step.
  const [invalid, setInvalid] = useState<Partial<Record<WizardStep, boolean>>>({});
  const validity = useMemo(
    () => Object.fromEntries(WIZARD_STEPS.map((s) => [s, (v: boolean) => setInvalid((p) => (Boolean(p[s]) === v ? p : { ...p, [s]: v }))])) as Record<WizardStep, (v: boolean) => void>,
    [],
  );
  // Steps the lister tried to leave with problems: their Zod issues are shown from then on.
  const [attempted, setAttempted] = useState<Partial<Record<WizardStep, boolean>>>({});
  const [blockedStep, setBlockedStep] = useState<WizardStep | null>(null);

  // Listing assistant: open suggestions, the confirmed fields (the "assistant filled" marks, saved whole), and a
  // counter that remounts the steps after a confirmed value is saved so their inputs show it.
  const [proposals, setProposals] = useState<AssistantProposal[]>([]);
  const [assistantBlocked, setAssistantBlocked] = useState<WizardStep | null>(null);
  const [revision, setRevision] = useState(0);
  const marks = useRef<Record<string, string | number | boolean>>(data.draft.assistantFilled);
  const stepProposals = proposals.filter((p) => p.step === step);

  const zodIssues = (s: WizardStep): IntakeIssues => (data.intake && (s === "details" || (INTAKE_STEPS as readonly string[]).includes(s)) ? intakeStepIssues(s as "details", checked, decimals) : {});
  const serverIssues = (s: WizardStep, all = saver.fieldErrors): IntakeIssues => {
    const out: IntakeIssues = {};
    if (s === "type" || s === "location" || s === "details") Object.assign(out, all[s]);
    for (const [k, v] of Object.entries(all.intake ?? {})) if (intakeFieldStep(k) === s) out[k] = v;
    return out;
  };
  const shownIssues = (s: WizardStep): IntakeIssues => ({ ...serverIssues(s), ...(attempted[s] ? zodIssues(s) : {}) });

  const setIntake = (patch: Partial<IntakeView>, save: IntakeStepInput, now = false) => {
    setLive((l) => ({ ...l, intake: { ...l.intake, ...patch } }));
    if (Object.keys(save).length) saver.schedule("intake", save, now);
  };

  const go = async (next: WizardStep) => {
    await saver.flush();
    // Moving on: the current step must pass its checks (Zod on its values, nothing refused by the server,
    // no typed value that is not a number). Going back never is blocked.
    if (steps.indexOf(next) > index) {
      // Open assistant suggestions on this step: confirm or discard each one first.
      if (proposals.some((p) => p.step === step)) {
        setAssistantBlocked(step);
        return;
      }
      const problems = invalid[step] || Object.keys(zodIssues(step)).length > 0 || Object.keys(serverIssues(step, saver.latestErrors())).length > 0;
      if (problems) {
        setAttempted((a) => ({ ...a, [step]: true }));
        setBlockedStep(step);
        return;
      }
    }
    setBlockedStep(null);
    setAssistantBlocked(null);
    setParams({ step: next }, { preventScrollReset: false });
    window.scrollTo({ top: 0 });
  };

  /** A confirmed suggestion: saved through the autosave like a typed value, then marked "assistant filled". */
  const confirmProposal = async (p: AssistantProposal) => {
    const def = ASSISTANT_FIELD_DEFS[p.field];
    if (def.group === "details") {
      if (p.field === "price" || p.field === "areaSqm" || p.field === "landAreaSqm") setLive((l) => ({ ...l, [p.field]: p.value as number }));
      saver.schedule("details", { [p.field]: p.value } as DetailsStep, true);
    } else if (def.group === "intake") {
      setIntake({ [p.field]: p.value } as Partial<IntakeView>, { [p.field]: p.value } as IntakeStepInput, true);
    } else if (def.group === "paymentPlan") {
      const paymentPlan = { ...(live.intake.paymentPlan ?? EMPTY_PLAN), [p.field.split(".")[1]!]: p.value };
      setIntake({ paymentPlan }, { paymentPlan }, true);
    } else {
      const finishes = { ...(live.intake.finishes ?? EMPTY_FINISHES), [p.field.split(".")[1]!]: p.value };
      setIntake({ finishes }, { finishes }, true);
    }
    marks.current = { ...marks.current, [p.field]: p.value };
    saver.schedule("assistant", { filled: marks.current }, true);
    setProposals((ps) => ps.filter((x) => x.field !== p.field));
    setAssistantBlocked(null);
    await saver.flush();
    setRevision((r) => r + 1);
  };
  const discardProposal = (p: AssistantProposal) => {
    setProposals((ps) => ps.filter((x) => x.field !== p.field));
    setAssistantBlocked(null);
  };

  const remove = async () => {
    if (!window.confirm(t("wizard.deleteConfirm"))) return;
    await deleteDraft(draft.id);
    navigate(`/${locale}/listings/new`);
  };

  // Fresh loader data after submitting (the autosave copy still says "draft" / "returned").
  if (!(EDITABLE_LISTING_STATUSES as readonly string[]).includes(data.draft.status)) return <Submitted draft={data.draft} />;
  const returned = data.returned;
  // Steps holding a field the reviewer asked to change.
  const flaggedSteps = new Set<WizardStep>(returned?.fields.map((f) => uiStep(RETURN_FIELDS[f], f)) ?? []);

  const intakeProps = (s: WizardStep) => ({
    draft,
    live: checked,
    issues: shownIssues(s),
    currency: data.country.currency,
    decimals,
    onIntake: setIntake,
    onValidity: validity[s],
  });

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t(returned ? "wizard.returned.title" : "wizard.editTitle")}</h1>
          <p className="text-sm text-muted">{t("wizard.stepOf", { n: index + 1, total: steps.length })}</p>
        </div>
        <div className="flex items-center gap-3">
          <SaveIndicator status={saver.status} />
          {!returned && (
            <TextButton tone="danger" onClick={() => void remove()}>
              {t("wizard.deleteDraft")}
            </TextButton>
          )}
        </div>
      </header>

      {returned && (
        <section role="status" aria-labelledby="returned-heading" className="rounded-2xl border border-primary-text bg-card p-4">
          <h2 id="returned-heading" className="font-semibold">
            {t("wizard.returned.heading")}
          </h2>
          <p className="mt-1 whitespace-pre-line text-sm">{returned.match ? t("wizard.returned.duplicateMatch") : returned.reason}</p>
          {returned.fields.length > 0 && <p className="mt-2 text-sm font-medium">{t("wizard.returned.change")}</p>}
          <ul className="mt-1 flex flex-wrap gap-2">
            {returned.fields.map((f) => (
              <li key={f}>
                <Button variant="secondary" size="sm" pill onClick={() => void go(uiStep(RETURN_FIELDS[f], f))}>
                  {t(`moderation.fields.${f}`)}
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">{t("wizard.returned.note")}</p>
        </section>
      )}

      <nav aria-label={t("wizard.stepsLabel")}>
        <ol className={`grid gap-1.5 ${steps.length > 5 ? "grid-cols-4 sm:grid-cols-8" : "grid-cols-5"}`}>
          {steps.map((s, i) => {
            const done = s !== "review" && !missing.some((m) => m.step === s);
            const current = s === step;
            return (
              <li key={s}>
                {/* eslint-disable-next-line aqar/no-raw-button -- a step tile (number, name, flag in a column): a navigation tab, not a labelled button */}
                <button
                  type="button"
                  onClick={() => void go(s)}
                  aria-current={current ? "step" : undefined}
                  className={`flex w-full flex-col items-center gap-1 rounded-lg border px-1 py-2 text-xs sm:text-sm ${
                    current ? "border-primary-text bg-card font-semibold" : "border-border hover:bg-card"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex size-6 items-center justify-center rounded-full text-xs ${done ? "bg-success text-on-primary" : current ? "bg-primary text-on-primary" : "bg-card text-muted"}`}
                  >
                    {done ? "✓" : i + 1}
                  </span>
                  {/* Eight steps: long names wrap to two lines instead of being cut. */}
                  <span className={`w-full text-center ${steps.length > 5 ? "line-clamp-2 leading-tight" : "truncate"}`}>{t(`wizard.steps.${s}`)}</span>
                  {flaggedSteps.has(s) && <span className="sr-only">{t("wizard.returned.stepFlag")}</span>}
                  {flaggedSteps.has(s) && <span aria-hidden="true" className="size-1.5 rounded-full bg-error" />}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {step === "details" && data.assistant && <AssistantPaste listingId={draft.id} status={data.assistant} onProposals={setProposals} />}
      <AssistantSuggestions
        proposals={stepProposals}
        draft={draft}
        currency={data.country.currency}
        decimals={decimals}
        onConfirm={(p) => void confirmProposal(p)}
        onDiscard={discardProposal}
      />
      {assistantBlocked === step && stepProposals.length > 0 && <Notice tone="error">{t("listingAssistant.pendingBlocked")}</Notice>}

      {step === "type" && (
        <section className={card}>
          <h2 className="mb-4 text-lg font-semibold">{t("wizard.type.heading")}</h2>
          <TypeChoices value={draft} onChange={(v) => saver.schedule("type", v, true)} />
        </section>
      )}
      {step === "location" && <StepLocation key={data.country.code} data={data} draft={draft} errors={saver.fieldErrors.location ?? {}} onSave={(v, now) => saver.schedule("location", v, now)} />}
      {step === "details" && (
        <>
          <StepDetails
            key={`${draft.propertyType}:${revision}`}
            draft={draft}
            currency={data.country.currency}
            decimals={decimals}
            tenureOptions={data.country.tenureOptions}
            errors={saver.fieldErrors.details ?? {}}
            showPrice={!data.intake}
            showFurnished={!data.intake}
            onValidity={validity.details}
            onSave={(v) => {
              if (v.areaSqm !== undefined || v.landAreaSqm !== undefined) setLive((l) => ({ ...l, ...(v.areaSqm !== undefined ? { areaSqm: v.areaSqm } : {}), ...(v.landAreaSqm !== undefined ? { landAreaSqm: v.landAreaSqm } : {}) }));
              saver.schedule("details", v);
            }}
          />
          {data.intake && <SpecsIntake key={`${typeKey}:${revision}`} {...intakeProps("details")} />}
        </>
      )}
      {step === "ownership" && (
        <StepOwnership
          key={`${typeKey}:${revision}`}
          {...intakeProps("ownership")}
          onPrice={(price) => {
            setLive((l) => ({ ...l, price }));
            saver.schedule("details", { price });
          }}
        />
      )}
      {step === "payment" && <StepPayment key={`${typeKey}:${revision}`} {...intakeProps("payment")} />}
      {step === "finishes" && <StepFinishes key={`${typeKey}:${revision}`} {...intakeProps("finishes")} onFurnished={(furnished) => saver.schedule("details", { furnished }, true)} />}
      {step === "photos" && <StepPhotos draft={draft} onImages={(images) => saver.setDraft((d) => ({ ...d, images }))} />}
      {/* Optional floor plans (SPEC §4.4), part of the listing-intake wizard. */}
      {step === "photos" && data.intake && <FloorPlans draft={draft} onPlans={(floorPlans) => saver.setDraft((d) => ({ ...d, floorPlans }))} />}
      {step === "review" && <AssistantFilled draft={draft} currency={data.country.currency} decimals={decimals} />}
      {step === "review" && (
        <StepReview
          data={data}
          draft={draft}
          missing={missing}
          intake={data.intake}
          onGo={(s) => void go(s)}
          onOffers={(v) => saver.schedule("review", { offersVisibility: v }, true)}
          beforeSubmit={saver.flush}
          onSubmitted={() => void revalidator.revalidate()}
        />
      )}

      {blockedStep === step && <Notice tone="error">{t("wizard.stepBlocked")}</Notice>}

      <div className="flex justify-between gap-3">
        {index > 0 ? (
          <Button variant="secondary" onClick={() => void go(steps[index - 1]!)}>
            {t("wizard.back")}
          </Button>
        ) : (
          <span />
        )}
        {index < steps.length - 1 && <Button onClick={() => void go(steps[index + 1]!)}>{t("wizard.next")}</Button>}
      </div>
    </div>
  );
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const t = useT();
  if (status === "idle") return <span aria-live="polite" className="text-sm" />;
  return (
    <span aria-live="polite" className={`text-sm ${status === "error" ? "text-error-text" : "text-muted"}`}>
      {t(`wizard.save.${status}`)}
    </span>
  );
}

function Submitted({ draft }: { draft: DraftView }) {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10">
      <section className={card} role="status">
        <h1 className="mb-2 text-2xl font-bold">{draft.status === "pending" ? t("wizard.review.submitted.heading") : t("wizard.notEditable")}</h1>
        {draft.status === "pending" && <p className="mb-4 text-muted">{t("wizard.review.submitted.body")}</p>}
        <div className="flex flex-wrap gap-3">
          <Link to={listingPath(locale, draft.id, draft.slug)} className={primaryButton}>
            {t("wizard.review.submitted.preview")}
          </Link>
          <Link to={`/${locale}/listings/new`} className={secondaryButton}>
            {t("wizard.review.submitted.another")}
          </Link>
        </div>
      </section>
    </div>
  );
}
