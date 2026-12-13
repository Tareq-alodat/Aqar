import { useEffect, useId, useState, type ReactNode } from "react";
import { formatPrice, Segmented, useLocale, useT } from "~/kernel";
import { FURNISHED_OPTIONS, type Furnished } from "~/kernel/shared";
import { hasField } from "~/modules/listings/propertyTypes";
import {
  AREA_BASES,
  canMarkReduced,
  CONSTRUCTION_STATUSES,
  hasBuilding,
  hasLandArea,
  hasPaymentPlan,
  LISTER_TYPES,
  MIXER_ORIGINS,
  OWNERSHIP_STATUSES,
  PRICE_STATES,
  SECURITY_DOOR_TYPES,
  type AreaBasis,
  type ConstructionStatus,
  type IntakeCheckInput,
  type IntakeIssues,
  type IntakeStepInput,
  type IntakeView,
  type ListerType,
  type MixerOrigin,
  type OwnershipStatus,
  type PriceState,
  type SecurityDoorType,
} from "~/modules/listings/schemas/intake";
import type { DraftView } from "~/modules/listings/schemas/listingForm";
import { parseNumber } from "./StepDetails";
import { card, fieldClasses, selectField, textareaField } from "./types";

/**
 * Listing intake, phase 1 (SPEC §7): the facts the lister states on the manual-entry wizard. The wizard keeps
 * the live values (`live`) so it can run each step's Zod check (`intakeStepIssues`) before moving on; these
 * parts show the controls, report typed values that are not numbers (`onValidity`), and save through `onIntake`
 * (a whole payment-plan or finishes block at a time, so queued autosaves never drop a sibling field).
 */

type Finishes = NonNullable<IntakeView["finishes"]>;
type Plan = NonNullable<IntakeView["paymentPlan"]>;

export interface IntakeStepProps {
  draft: DraftView;
  live: IntakeCheckInput;
  /** Problems to show by field: the step's Zod issues once the lister tried to move on, then the server's. */
  issues: IntakeIssues;
  currency: string;
  decimals: number;
  onIntake: (patch: Partial<IntakeView>, save: IntakeStepInput, now?: boolean) => void;
  onValidity: (invalid: boolean) => void;
}

const EMPTY_FINISHES: Finishes = {
  fixtureBrand: null,
  mixerOrigin: null,
  securityDoorType: null,
  furnitureBrand: null,
  furnitureHasWarranty: null,
  homeSystemsQualityIndex: null,
  finishesNotes: null,
};
const EMPTY_PLAN: Plan = { downPayment: null, monthlyInstallment: null, installmentMonths: null, deliveryLinkedBalancePct: null };

/** A label, its control, and a hint or an error tied to it. */
function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs text-error-text">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id: string, error: string | null | undefined, hint?: string) => (error ? `${id}-error` : hint ? `${id}-hint` : undefined);

/** The step's message for an issue code (Zod or server). */
function useIssue(issues: IntakeIssues, decimals: number) {
  const t = useT();
  return (...keys: string[]): string | null => {
    for (const k of keys) {
      const code = issues[k];
      if (code) return t(`wizard.intake.errors.${code}`, { decimals });
    }
    return null;
  };
}

/** Raw text for numeric inputs: valid numbers are passed on, anything else stays local and marks the step invalid. */
function useNumbers<K extends string>(initial: Record<K, number | null>, onValidity: (invalid: boolean) => void) {
  const [raw, setRaw] = useState<Record<K, string>>(() => Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v === null ? "" : String(v)])) as Record<K, string>);
  const [bad, setBad] = useState<Partial<Record<K, boolean>>>({});
  const invalid = Object.values(bad).some(Boolean);
  useEffect(() => onValidity(invalid), [invalid, onValidity]);
  /** Returns the parsed value when valid (null = empty), else undefined. */
  const set = (key: K, text: string, opts: { integer?: boolean; min?: number; max?: number } = {}): number | null | undefined => {
    setRaw((r) => ({ ...r, [key]: text }));
    const v = parseNumber(text);
    const ok = v === null || (!Number.isNaN(v) && v >= (opts.min ?? 0) && (opts.max === undefined || v <= opts.max) && (!opts.integer || Number.isInteger(v)));
    setBad((b) => ({ ...b, [key]: !ok }));
    return ok ? v : undefined;
  };
  return { raw, bad, set };
}

function NumberInput({ id, value, onChange, invalid, decimal, describedById }: { id: string; value: string; onChange: (v: string) => void; invalid: boolean; decimal?: boolean; describedById?: string }) {
  return (
    <input
      id={id}
      dir="ltr"
      inputMode={decimal ? "decimal" : "numeric"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedById}
      className={fieldClasses(invalid, "text-start")}
    />
  );
}

function Select<V extends string>({
  id,
  value,
  options,
  label,
  onChange,
  invalid,
  describedById,
  disabled,
}: {
  id: string;
  value: V | null;
  options: readonly V[];
  label: (v: V) => string;
  onChange: (v: V | null) => void;
  invalid?: boolean;
  describedById?: string;
  disabled?: (v: V) => boolean;
}) {
  const t = useT();
  return (
    <select
      id={id}
      value={value ?? ""}
      onChange={(e) => onChange((e.target.value || null) as V | null)}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedById}
      className={invalid ? fieldClasses(true, "cursor-pointer") : selectField}
    >
      <option value="">{t("wizard.details.notSet")}</option>
      {options.map((o) => (
        <option key={o} value={o} disabled={disabled?.(o)}>
          {label(o)}
        </option>
      ))}
    </select>
  );
}

// ── Details step: area bases and construction ───────────────────────────────

/** Under the details step: which measurement each area is, and whether the building is ready. */
export function SpecsIntake({ draft, live, issues, decimals, onIntake }: IntakeStepProps) {
  const t = useT();
  const id = useId();
  const issue = useIssue(issues, decimals);
  const type = draft.propertyType;
  const i = live.intake;
  const building = hasBuilding(type);
  const basisLabel = (b: AreaBasis) => t(`listingIntake.areaBasis.${b}`);

  const areaErr = issue("areaBasis");
  const landErr = issue("landAreaBasis");
  const deliveryErr = issue("expectedDeliveryDate");
  return (
    <section className={card} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="mb-1 text-lg font-semibold">
        {t("wizard.intake.specs.heading")}
      </h2>
      <p className="mb-3 text-sm text-muted">{t("wizard.intake.specs.hint")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-area-basis`} label={t(type === "land" ? "wizard.intake.specs.landAreaBasisOfLand" : "wizard.intake.specs.areaBasis")} error={areaErr}>
          <Select
            id={`${id}-area-basis`}
            value={i.areaBasis}
            options={AREA_BASES}
            label={basisLabel}
            invalid={Boolean(areaErr)}
            describedById={describedBy(`${id}-area-basis`, areaErr)}
            onChange={(v) => onIntake({ areaBasis: v }, { areaBasis: v }, true)}
          />
        </Field>
        {hasLandArea(type) && (
          <Field id={`${id}-land-basis`} label={t("wizard.intake.specs.landAreaBasis")} error={landErr}>
            <Select
              id={`${id}-land-basis`}
              value={i.landAreaBasis}
              options={AREA_BASES}
              label={basisLabel}
              invalid={Boolean(landErr)}
              describedById={describedBy(`${id}-land-basis`, landErr)}
              onChange={(v) => onIntake({ landAreaBasis: v }, { landAreaBasis: v }, true)}
            />
          </Field>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">{t("wizard.intake.specs.separateAreas")}</p>

      {building && (
        <div className="mt-5 flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span id={`${id}-construction`} className="text-sm font-medium">
              {t("wizard.intake.specs.construction")}
            </span>
            <Segmented<ConstructionStatus | "none">
              label={t("wizard.intake.specs.construction")}
              value={i.constructionStatus ?? "none"}
              options={[
                { value: "none", label: t("wizard.details.notSet") },
                ...CONSTRUCTION_STATUSES.map((c) => ({ value: c, label: t(`listingIntake.constructionStatus.${c}`) })),
              ]}
              onChange={(v) => {
                const status = v === "none" ? null : v;
                // A ready (or unstated) building has no delivery date.
                const date = status === "under_construction" ? i.expectedDeliveryDate : null;
                onIntake({ constructionStatus: status, expectedDeliveryDate: date }, { constructionStatus: status, expectedDeliveryDate: date }, true);
              }}
              className="self-start"
            />
          </div>
          {i.constructionStatus === "under_construction" && (
            <div className="sm:max-w-xs">
              <Field id={`${id}-delivery`} label={t("wizard.intake.specs.expectedDelivery")} hint={t("wizard.intake.specs.expectedDeliveryHint")} error={deliveryErr}>
                <input
                  id={`${id}-delivery`}
                  type="date"
                  dir="ltr"
                  value={i.expectedDeliveryDate ?? ""}
                  min="2000-01-01"
                  max="2100-12-31"
                  onChange={(e) => {
                    const v = e.target.value || null;
                    onIntake({ expectedDeliveryDate: v }, { expectedDeliveryDate: v });
                  }}
                  aria-invalid={deliveryErr ? true : undefined}
                  aria-describedby={describedBy(`${id}-delivery`, deliveryErr, "hint")}
                  className={fieldClasses(Boolean(deliveryErr), "text-start")}
                />
              </Field>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── Ownership & price ───────────────────────────────────────────────────────

export function StepOwnership({ draft, live, issues, currency, decimals, onIntake, onValidity, onPrice }: IntakeStepProps & { onPrice: (price: number | null) => void }) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const issue = useIssue(issues, decimals);
  const i = live.intake;
  const nums = useNumbers({ price: live.price, num: i.sharedFractionNumerator, den: i.sharedFractionDenominator, owners: i.sharedCoOwnersCount }, onValidity);

  const priceLabel =
    draft.listingType === "rent" && draft.rentPeriod
      ? t(`wizard.details.rentPrice.${draft.rentPeriod}`)
      : draft.listingType === "exchange"
        ? t("wizard.details.exchangePrice")
        : t("wizard.details.price");
  const reducedOk = canMarkReduced(live.price, i.previousAskingPrice);
  const priceErr = nums.bad.price ? t("wizard.location.fieldErrors.invalid") : issue("price");
  const stateErr = issue("priceState");
  const fractionErr = nums.bad.num || nums.bad.den ? t("wizard.location.fieldErrors.invalid") : issue("sharedFraction");
  const ownersErr = nums.bad.owners ? t("wizard.location.fieldErrors.invalid") : issue("sharedCoOwnersCount");

  /** The fraction is saved once both parts are typed (or both cleared). */
  const setFraction = (part: "num" | "den", text: string) => {
    const v = nums.set(part, text, { integer: true, min: 1, max: 100_000 });
    if (v === undefined) return;
    const n = part === "num" ? v : (parseNumber(nums.raw.num) ?? null);
    const d = part === "den" ? v : (parseNumber(nums.raw.den) ?? null);
    const patch = { sharedFractionNumerator: Number.isNaN(n) ? null : n, sharedFractionDenominator: Number.isNaN(d) ? null : d };
    if ((patch.sharedFractionNumerator === null) === (patch.sharedFractionDenominator === null)) onIntake(patch, patch);
    else onIntake(patch, {});
  };

  return (
    <div className="flex flex-col gap-5">
      <section className={card} aria-labelledby={`${id}-ownership`}>
        <h2 id={`${id}-ownership`} className="mb-1 text-lg font-semibold">
          {t("wizard.intake.ownership.heading")}
        </h2>
        <p className="mb-3 text-sm text-muted">{t("wizard.intake.ownership.hint")}</p>
        <Segmented<OwnershipStatus | "none">
          label={t("wizard.intake.ownership.status")}
          value={i.ownershipStatus ?? "none"}
          options={[{ value: "none", label: t("wizard.details.notSet") }, ...OWNERSHIP_STATUSES.map((o) => ({ value: o, label: t(`listingIntake.ownershipStatus.${o}`) }))]}
          onChange={(v) => {
            const status = v === "none" ? null : v;
            const clear = status === "shared" ? {} : { sharedFractionNumerator: null, sharedFractionDenominator: null, sharedCoOwnersCount: null };
            onIntake({ ownershipStatus: status, ...clear }, { ownershipStatus: status }, true);
          }}
        />
        {i.ownershipStatus === "shared" && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <fieldset className="flex flex-col gap-1.5" aria-describedby={fractionErr ? `${id}-fraction-error` : `${id}-fraction-hint`}>
              <legend className="mb-1.5 text-sm font-medium">{t("wizard.intake.ownership.fraction")}</legend>
              {/* A fraction reads numerator / denominator in both languages (Western digits, SPEC §14). */}
              <div dir="ltr" className="flex items-center gap-2">
                <label htmlFor={`${id}-num`} className="sr-only">
                  {t("wizard.intake.ownership.numerator")}
                </label>
                <NumberInput id={`${id}-num`} value={nums.raw.num} invalid={Boolean(fractionErr)} onChange={(v) => setFraction("num", v)} />
                <span aria-hidden="true" className="text-lg text-muted">
                  /
                </span>
                <label htmlFor={`${id}-den`} className="sr-only">
                  {t("wizard.intake.ownership.denominator")}
                </label>
                <NumberInput id={`${id}-den`} value={nums.raw.den} invalid={Boolean(fractionErr)} onChange={(v) => setFraction("den", v)} />
              </div>
              {fractionErr ? (
                <p id={`${id}-fraction-error`} className="text-xs text-error-text">
                  {fractionErr}
                </p>
              ) : (
                <p id={`${id}-fraction-hint`} className="text-xs text-muted">
                  {t("wizard.intake.ownership.fractionHint")}
                </p>
              )}
            </fieldset>
            <Field id={`${id}-owners`} label={t("wizard.intake.ownership.coOwners")} hint={t("wizard.intake.ownership.coOwnersHint")} error={ownersErr}>
              <NumberInput
                id={`${id}-owners`}
                value={nums.raw.owners}
                invalid={Boolean(ownersErr)}
                describedById={describedBy(`${id}-owners`, ownersErr, "hint")}
                onChange={(text) => {
                  const v = nums.set("owners", text, { integer: true, min: 2, max: 1000 });
                  if (v !== undefined) onIntake({ sharedCoOwnersCount: v }, { sharedCoOwnersCount: v });
                }}
              />
            </Field>
          </div>
        )}
        <div className="mt-4 sm:max-w-xs">
          <Field id={`${id}-lister`} label={t("wizard.intake.ownership.listerType")} hint={t("wizard.intake.ownership.listerTypeHint")}>
            <Select<ListerType>
              id={`${id}-lister`}
              value={i.listerType}
              options={LISTER_TYPES}
              label={(v) => t(`listingIntake.listerType.${v}`)}
              describedById={`${id}-lister-hint`}
              onChange={(v) => onIntake({ listerType: v }, { listerType: v }, true)}
            />
          </Field>
        </div>
      </section>

      <section className={card} aria-labelledby={`${id}-price`}>
        <h2 id={`${id}-price`} className="mb-3 text-lg font-semibold">
          {t("wizard.intake.price.heading")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-price-input`} label={priceLabel} hint={t("wizard.details.priceHint", { currency, decimals })} error={priceErr}>
            <NumberInput
              id={`${id}-price-input`}
              decimal
              value={nums.raw.price}
              invalid={Boolean(priceErr)}
              describedById={describedBy(`${id}-price-input`, priceErr, "hint")}
              onChange={(text) => {
                const v = nums.set("price", text, { max: 100_000_000_000 });
                if (v !== undefined) onPrice(v);
              }}
            />
          </Field>
          <Field id={`${id}-state`} label={t("wizard.intake.price.state")} hint={reducedOk ? undefined : t("wizard.intake.price.reducedHint")} error={stateErr}>
            <Select<PriceState>
              id={`${id}-state`}
              value={i.priceState}
              options={PRICE_STATES}
              label={(v) => t(`listingIntake.priceState.${v}`)}
              invalid={Boolean(stateErr)}
              describedById={describedBy(`${id}-state`, stateErr, reducedOk ? undefined : "hint")}
              disabled={(v) => v === "reduced" && !reducedOk && i.priceState !== "reduced"}
              onChange={(v) => onIntake({ priceState: v }, { priceState: v }, true)}
            />
          </Field>
        </div>
        {reducedOk && i.previousAskingPrice !== null && (
          <p className="mt-2 text-xs text-muted">
            {t("wizard.intake.price.previous", { price: formatPrice(i.previousAskingPrice, currency, decimals, locale) })}
          </p>
        )}
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input
            id={`${id}-fee`}
            type="checkbox"
            checked={i.registrationFeeExempt}
            onChange={(e) => onIntake({ registrationFeeExempt: e.target.checked }, { registrationFeeExempt: e.target.checked }, true)}
            className="mt-1 accent-primary"
          />
          <span>
            {t("wizard.intake.price.feeExempt")}
            <span className="block text-xs text-muted">{t("wizard.intake.price.feeExemptHint")}</span>
          </span>
        </label>
      </section>
    </div>
  );
}

// ── Payment plan ────────────────────────────────────────────────────────────

export function StepPayment({ draft, live, issues, currency, decimals, onIntake, onValidity }: IntakeStepProps) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const issue = useIssue(issues, decimals);
  const plan = live.intake.paymentPlan;
  const p = plan ?? EMPTY_PLAN;
  const nums = useNumbers({ down: p.downPayment, monthly: p.monthlyInstallment, months: p.installmentMonths, pct: p.deliveryLinkedBalancePct }, onValidity);

  if (!hasPaymentPlan(draft.listingType)) {
    return (
      <section className={card}>
        <h2 className="mb-1 text-lg font-semibold">{t("wizard.intake.payment.heading")}</h2>
        <p className="text-sm text-muted">{t("wizard.intake.payment.saleOnly")}</p>
      </section>
    );
  }

  const setPlan = (next: Plan) => onIntake({ paymentPlan: next }, { paymentPlan: next });
  const total = plan && plan.downPayment !== null && plan.monthlyInstallment !== null && plan.installmentMonths !== null ? plan.downPayment + plan.monthlyInstallment * plan.installmentMonths : null;
  const err = (key: "down" | "monthly" | "months" | "pct", field: string) => (nums.bad[key] ? t("wizard.location.fieldErrors.invalid") : issue(`paymentPlan.${field}`));
  const moneyHint = t("wizard.intake.payment.moneyHint", { currency, decimals });

  return (
    <section className={card} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="mb-1 text-lg font-semibold">
        {t("wizard.intake.payment.heading")}
      </h2>
      <p className="mb-3 text-sm text-muted">{t("wizard.intake.payment.hint")}</p>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          id={`${id}-has`}
          type="checkbox"
          checked={plan !== null}
          onChange={(e) => onIntake({ paymentPlan: e.target.checked ? EMPTY_PLAN : null }, { paymentPlan: e.target.checked ? EMPTY_PLAN : null }, true)}
          className="accent-primary"
        />
        {t("wizard.intake.payment.has")}
      </label>
      {plan && (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field id={`${id}-down`} label={t("wizard.intake.payment.downPayment")} hint={moneyHint} error={err("down", "downPayment")}>
              <NumberInput
                id={`${id}-down`}
                decimal
                value={nums.raw.down}
                invalid={Boolean(err("down", "downPayment"))}
                describedById={describedBy(`${id}-down`, err("down", "downPayment"), "hint")}
                onChange={(text) => {
                  const v = nums.set("down", text, { max: 100_000_000_000 });
                  if (v !== undefined) setPlan({ ...plan, downPayment: v });
                }}
              />
            </Field>
            <Field id={`${id}-monthly`} label={t("wizard.intake.payment.monthly")} hint={moneyHint} error={err("monthly", "monthlyInstallment")}>
              <NumberInput
                id={`${id}-monthly`}
                decimal
                value={nums.raw.monthly}
                invalid={Boolean(err("monthly", "monthlyInstallment"))}
                describedById={describedBy(`${id}-monthly`, err("monthly", "monthlyInstallment"), "hint")}
                onChange={(text) => {
                  const v = nums.set("monthly", text, { max: 100_000_000_000 });
                  if (v !== undefined) setPlan({ ...plan, monthlyInstallment: v });
                }}
              />
            </Field>
            <Field id={`${id}-months`} label={t("wizard.intake.payment.months")} error={err("months", "installmentMonths")}>
              <NumberInput
                id={`${id}-months`}
                value={nums.raw.months}
                invalid={Boolean(err("months", "installmentMonths"))}
                describedById={describedBy(`${id}-months`, err("months", "installmentMonths"))}
                onChange={(text) => {
                  const v = nums.set("months", text, { integer: true, min: 1, max: 600 });
                  if (v !== undefined) setPlan({ ...plan, installmentMonths: v });
                }}
              />
            </Field>
            <Field id={`${id}-pct`} label={t("wizard.intake.payment.deliveryPct")} hint={t("wizard.intake.payment.deliveryPctHint")} error={err("pct", "deliveryLinkedBalancePct")}>
              <NumberInput
                id={`${id}-pct`}
                decimal
                value={nums.raw.pct}
                invalid={Boolean(err("pct", "deliveryLinkedBalancePct"))}
                describedById={describedBy(`${id}-pct`, err("pct", "deliveryLinkedBalancePct"), "hint")}
                onChange={(text) => {
                  const v = nums.set("pct", text, { max: 100 });
                  if (v !== undefined) setPlan({ ...plan, deliveryLinkedBalancePct: v });
                }}
              />
            </Field>
          </div>
          {total !== null && <p className="mt-3 text-sm text-muted">{t("wizard.intake.payment.total", { total: formatPrice(total, currency, decimals, locale) })}</p>}
        </>
      )}
    </section>
  );
}

// ── Finishes ────────────────────────────────────────────────────────────────

export function StepFinishes({ draft, live, issues, decimals, onIntake, onFurnished }: IntakeStepProps & { onFurnished: (v: Furnished | null) => void }) {
  const t = useT();
  const id = useId();
  const issue = useIssue(issues, decimals);
  const type = draft.propertyType;
  const f = live.intake.finishes ?? EMPTY_FINISHES;
  const [furnished, setFurnished] = useState<Furnished | null>(draft.details.furnished);

  if (!hasBuilding(type)) {
    return (
      <section className={card}>
        <h2 className="mb-1 text-lg font-semibold">{t("wizard.intake.finishes.heading")}</h2>
        <p className="text-sm text-muted">{t("wizard.intake.finishes.notForLand")}</p>
      </section>
    );
  }

  const set = (patch: Partial<Finishes>, now = false) => {
    const next = { ...f, ...patch };
    onIntake({ finishes: next }, { finishes: next }, now);
  };
  const text = (v: string) => (v.trim() ? v : null);
  const notesErr = issue("finishesNotes");

  return (
    <div className="flex flex-col gap-5">
      <section className={card} aria-labelledby={`${id}-fitout`}>
        <h2 id={`${id}-fitout`} className="mb-1 text-lg font-semibold">
          {t("wizard.intake.finishes.heading")}
        </h2>
        <p className="mb-3 text-sm text-muted">{t("wizard.intake.finishes.hint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-fixtures`} label={t("wizard.intake.finishes.fixtureBrand")} error={issue("fixtureBrand")}>
            <input id={`${id}-fixtures`} value={f.fixtureBrand ?? ""} maxLength={80} onChange={(e) => set({ fixtureBrand: text(e.target.value) })} className={fieldClasses(false)} />
          </Field>
          <Field id={`${id}-mixer`} label={t("wizard.intake.finishes.mixerOrigin")}>
            <Select<MixerOrigin> id={`${id}-mixer`} value={f.mixerOrigin} options={MIXER_ORIGINS} label={(v) => t(`listingIntake.mixerOrigin.${v}`)} onChange={(v) => set({ mixerOrigin: v }, true)} />
          </Field>
          <Field id={`${id}-door`} label={t("wizard.intake.finishes.securityDoor")}>
            <Select<SecurityDoorType>
              id={`${id}-door`}
              value={f.securityDoorType}
              options={SECURITY_DOOR_TYPES}
              label={(v) => t(`listingIntake.securityDoorType.${v}`)}
              onChange={(v) => set({ securityDoorType: v }, true)}
            />
          </Field>
        </div>

        <fieldset className="mt-5">
          <legend className="mb-1 text-sm font-medium">{t("wizard.intake.finishes.quality")}</legend>
          <p id={`${id}-quality-hint`} className="mb-2 text-xs text-muted">
            {t("wizard.intake.finishes.qualityHint")}
          </p>
          <Segmented<"none" | "1" | "2" | "3" | "4" | "5">
            label={t("wizard.intake.finishes.quality")}
            value={f.homeSystemsQualityIndex === null ? "none" : (String(f.homeSystemsQualityIndex) as "1")}
            options={[{ value: "none", label: t("wizard.details.notSet") }, ...(["1", "2", "3", "4", "5"] as const).map((v) => ({ value: v, label: <bdi>{v}</bdi> }))]}
            onChange={(v) => set({ homeSystemsQualityIndex: v === "none" ? null : Number(v) }, true)}
          />
        </fieldset>
      </section>

      <section className={card} aria-labelledby={`${id}-furniture`}>
        <h2 id={`${id}-furniture`} className="mb-3 text-lg font-semibold">
          {t("wizard.intake.finishes.furnitureHeading")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {hasField(type, "furnished") && (
            <Field id={`${id}-furnished`} label={t("wizard.intake.finishes.furnishing")}>
              <Select<Furnished>
                id={`${id}-furnished`}
                value={furnished}
                options={FURNISHED_OPTIONS}
                label={(v) => t(`listingIntake.furnishing.${v}`)}
                onChange={(v) => {
                  setFurnished(v);
                  onFurnished(v);
                }}
              />
            </Field>
          )}
          <Field id={`${id}-furniture-brand`} label={t("wizard.intake.finishes.furnitureBrand")}>
            <input id={`${id}-furniture-brand`} value={f.furnitureBrand ?? ""} maxLength={80} onChange={(e) => set({ furnitureBrand: text(e.target.value) })} className={fieldClasses(false)} />
          </Field>
          <Field id={`${id}-warranty`} label={t("wizard.intake.finishes.warranty")}>
            <select
              id={`${id}-warranty`}
              value={f.furnitureHasWarranty === null ? "" : f.furnitureHasWarranty ? "yes" : "no"}
              onChange={(e) => set({ furnitureHasWarranty: e.target.value === "" ? null : e.target.value === "yes" }, true)}
              className={selectField}
            >
              <option value="">{t("wizard.details.notSet")}</option>
              <option value="yes">{t("wizard.intake.finishes.warrantyYes")}</option>
              <option value="no">{t("wizard.intake.finishes.warrantyNo")}</option>
            </select>
          </Field>
        </div>
        <div className="mt-4">
          <Field id={`${id}-notes`} label={t("wizard.intake.finishes.notes")} hint={t("wizard.intake.finishes.notesHint")} error={notesErr}>
            <textarea
              id={`${id}-notes`}
              value={f.finishesNotes ?? ""}
              maxLength={2000}
              rows={4}
              aria-describedby={describedBy(`${id}-notes`, notesErr, "hint")}
              onChange={(e) => set({ finishesNotes: text(e.target.value) })}
              className={textareaField}
            />
          </Field>
        </div>
      </section>
    </div>
  );
}
