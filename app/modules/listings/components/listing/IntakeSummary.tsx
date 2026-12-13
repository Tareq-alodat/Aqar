import { Fragment, type ReactNode } from "react";
import { formatPrice, useLocale, useT } from "~/kernel";
import { ltrIsolate } from "~/kernel/shared";
import type { IntakeView } from "~/modules/listings/schemas/intake";

/** Whether the lister stated any intake fact (the review shows the section only then). */
export function intakeStated(i: IntakeView): boolean {
  return Boolean(i.ownershipStatus || i.listerType || i.areaBasis || i.landAreaBasis || i.constructionStatus || i.priceState || i.registrationFeeExempt || i.paymentPlan || i.finishes);
}

/**
 * The listing's intake facts (SPEC §7, phase 1) as a list of what the lister stated, for the supervisor's review.
 * Private: shown only where the editing view is (owner, staff in scope); never on a public page. Nothing is shown
 * when no fact was stated.
 */
export function IntakeSummary({ intake: i, currency, decimals, row }: { intake: IntakeView; currency: string; decimals: number; row: (k: string, v: ReactNode) => ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const money = (v: number | null) => (v === null ? "—" : <bdi>{formatPrice(v, currency, decimals, locale)}</bdi>);
  const rows: Array<[string, ReactNode]> = [];
  if (i.ownershipStatus) {
    const share = i.ownershipStatus === "shared" && i.sharedFractionNumerator !== null && i.sharedFractionDenominator !== null ? ` · ${ltrIsolate(`${i.sharedFractionNumerator}/${i.sharedFractionDenominator}`)}` : "";
    rows.push([t("wizard.intake.ownership.status"), `${t(`listingIntake.ownershipStatus.${i.ownershipStatus}`)}${share}`]);
    if (i.sharedCoOwnersCount !== null) rows.push([t("wizard.intake.ownership.coOwners"), String(i.sharedCoOwnersCount)]);
  }
  if (i.listerType) rows.push([t("wizard.intake.ownership.listerType"), t(`listingIntake.listerType.${i.listerType}`)]);
  if (i.areaBasis) rows.push([t("wizard.intake.specs.areaBasis"), t(`listingIntake.areaBasis.${i.areaBasis}`)]);
  if (i.landAreaBasis) rows.push([t("wizard.intake.specs.landAreaBasis"), t(`listingIntake.areaBasis.${i.landAreaBasis}`)]);
  if (i.constructionStatus) {
    rows.push([t("wizard.intake.specs.construction"), `${t(`listingIntake.constructionStatus.${i.constructionStatus}`)}${i.expectedDeliveryDate ? ` · ${ltrIsolate(i.expectedDeliveryDate)}` : ""}`]);
  }
  if (i.priceState) rows.push([t("wizard.intake.price.state"), t(`listingIntake.priceState.${i.priceState}`)]);
  if (i.registrationFeeExempt) rows.push([t("wizard.intake.price.feeExemptShort"), t("wizard.intake.finishes.warrantyYes")]);
  if (i.paymentPlan) {
    const p = i.paymentPlan;
    rows.push([t("wizard.intake.payment.downPayment"), money(p.downPayment)]);
    rows.push([t("wizard.intake.payment.monthly"), money(p.monthlyInstallment)]);
    rows.push([t("wizard.intake.payment.months"), p.installmentMonths === null ? "—" : String(p.installmentMonths)]);
    if (p.deliveryLinkedBalancePct !== null) rows.push([t("wizard.intake.payment.deliveryPct"), String(p.deliveryLinkedBalancePct)]);
  }
  const f = i.finishes;
  if (f) {
    if (f.fixtureBrand) rows.push([t("wizard.intake.finishes.fixtureBrand"), f.fixtureBrand]);
    if (f.mixerOrigin) rows.push([t("wizard.intake.finishes.mixerOrigin"), t(`listingIntake.mixerOrigin.${f.mixerOrigin}`)]);
    if (f.securityDoorType) rows.push([t("wizard.intake.finishes.securityDoor"), t(`listingIntake.securityDoorType.${f.securityDoorType}`)]);
    if (f.homeSystemsQualityIndex !== null) rows.push([t("wizard.intake.finishes.quality"), `${f.homeSystemsQualityIndex}/5`]);
    if (f.furnitureBrand) rows.push([t("wizard.intake.finishes.furnitureBrand"), f.furnitureBrand]);
    if (f.furnitureHasWarranty !== null) rows.push([t("wizard.intake.finishes.warranty"), t(f.furnitureHasWarranty ? "wizard.intake.finishes.warrantyYes" : "wizard.intake.finishes.warrantyNo")]);
    if (f.finishesNotes) rows.push([t("wizard.intake.finishes.notes"), <span className="whitespace-pre-line">{f.finishesNotes}</span>]);
  }
  if (!rows.length) return null;
  return <>{rows.map(([k, v]) => <Fragment key={k}>{row(k, v)}</Fragment>)}</>;
}
