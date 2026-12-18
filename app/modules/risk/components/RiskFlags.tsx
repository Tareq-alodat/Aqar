import { Form } from "react-router";
import { ShieldAlert } from "lucide-react";
import { backofficeErrorText, Card, formatDay, formatNumber, formatPrice, Notice, PrimaryButton, SelectField, TextAreaField, useLocale, useT } from "~/kernel";
import { RISK_FLAG_LEVELS, type RiskFlagLevel, type RiskFlagView } from "../flags";

/**
 * The review screen's risk flags (SPEC §31.3): every open flag with its level and figures, the latest decided
 * ones, and — for staff who may act on the listing — resolve / dismiss (with a reason) and "raise a flag".
 * Staff only: this component is never rendered on a page the lister can open (SPEC §31.4).
 *
 * Its forms post to the page's action with `intent=flag` (raise) and `intent=flagDecision` (resolve / dismiss).
 */

export type RiskFlagResult = { intent: "flag" | "flagDecision"; ok: boolean; error?: string; fields?: Record<string, string>; flagId?: number } | undefined;

const LEVEL_CLASSES: Record<RiskFlagLevel, string> = {
  danger: "border-error bg-error/15 text-error-text",
  warning: "border-error/40 bg-error/10 text-error-text",
  info: "border-border bg-background text-foreground",
};

export function RiskLevelBadge({ level }: { level: RiskFlagLevel }) {
  const t = useT();
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${LEVEL_CLASSES[level]}`}>{t(`risk.levels.${level}`)}</span>;
}

/** The flag's figures as a sentence (numbers formatted for the locale; never listing text). */
export function RiskFlagDetailsText({ flag, office, decimals }: { flag: Pick<RiskFlagView, "type" | "details" | "reason" | "source">; office?: string | null; decimals: number }) {
  const t = useT();
  const locale = useLocale();
  const d = flag.details;
  const n = (v: unknown, digits = 0) => (typeof v === "number" ? formatNumber(v, locale, digits) : "—");
  const money = (v: unknown) => (typeof v === "number" && typeof d.currency === "string" ? formatPrice(v, d.currency, decimals, locale) : "—");
  const day = (v: unknown) => (typeof v === "string" ? formatDay(v, locale) : "—");
  switch (flag.type) {
    case "location_review":
      return <>{t("risk.details.location_review", { distance: n(d.distanceM) })}</>;
    case "dls_area_mismatch":
      return <>{t("risk.details.dls_area_mismatch", { listing: n(d.listingAreaSqm, 2), dls: n(d.dlsAreaSqm, 2), diff: n(d.diffPct, 1), tolerance: n(d.tolerancePct, 1) })}</>;
    case "dls_pin_distance":
      return <>{t("risk.details.dls_pin_distance", { distance: n(d.distanceM), max: n(d.maxDistanceM) })}</>;
    case "duplicate_identifier":
    case "same_building":
      return <>{t(`risk.details.${flag.type}`, { count: typeof d.listings === "number" ? d.listings : 0 })}</>;
    case "licence_grace":
      return <>{t(`risk.details.licence_grace.${d.state === "expired" ? "expired" : "grace"}`, { office: office ?? "—", expiresOn: day(d.expiresOn), graceUntil: day(d.graceUntil) })}</>;
    case "price_below_admin_value":
      return (
        <bdi>
          {t("risk.details.price_below_admin_value", {
            price: money(d.askingPrice),
            value: money(d.adminValue),
            perSqm: money(d.adminPricePerSqm),
            area: n(d.dlsAreaSqm, 2),
            shortfall: n(d.shortfallPct, 1),
          })}
        </bdi>
      );
    case "type_review":
      return <>{t("risk.details.type_review")}</>;
    case "duplicate_match":
      return <>{t(`risk.details.duplicate_match.${d.kind === "exact" ? "exact" : "approximate"}`, { count: typeof d.matches === "number" ? d.matches : 1 })}</>;
    case "staff_concern":
      return <bdi>{flag.reason}</bdi>;
  }
}

export function RiskFlagsPanel({
  flags,
  canAct,
  office,
  decimals,
  busy,
  result,
}: {
  flags: { open: RiskFlagView[]; decided: RiskFlagView[] };
  canAct: boolean;
  office?: string | null;
  /** The listing country's currency decimals (CLAUDE.md rule 5). */
  decimals: number;
  busy: unknown;
  result: RiskFlagResult;
}) {
  const t = useT();
  const locale = useLocale();
  const when = (iso: string) => new Date(iso).toLocaleString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium", timeStyle: "short" });
  const decisionErr = result?.intent === "flagDecision" && !result.ok ? result : undefined;
  const raiseErr = result?.intent === "flag" && !result.ok ? result : undefined;

  return (
    <Card title={t("risk.heading")} id="risk-flags">
      <p className="mb-3 text-sm text-muted">{t("risk.intro")}</p>
      {result?.ok && <Notice tone="success">{t(result.intent === "flag" ? "risk.done.raised" : "risk.done.decided")}</Notice>}
      {flags.open.length === 0 ? (
        <p className="text-sm text-muted">{t("risk.none")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {flags.open.map((f) => (
            <li key={f.id} className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldAlert aria-hidden="true" className="size-4 text-muted" />
                <span className="font-semibold">{t(`risk.types.${f.type}`)}</span>
                <RiskLevelBadge level={f.level} />
              </div>
              <p className="mt-1 text-sm">
                <RiskFlagDetailsText flag={f} office={office} decimals={decimals} />
              </p>
              <p className="mt-1 text-xs text-muted">{t("risk.raised", { by: f.raisedBy ?? t("risk.system"), at: when(f.raisedAt) })}</p>
              {/* A match is decided only in the matches panel, with its own decisions (SPEC §40.1a). */}
              {canAct && f.type === "duplicate_match" && (
                <a href="#duplicate-matches" className="mt-2 inline-block text-sm text-primary-text underline">
                  {t("risk.decideMatch")}
                </a>
              )}
              {canAct && f.type !== "duplicate_match" && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm text-primary-text">{t("risk.decide")}</summary>
                  <Form method="post" className="mt-2 flex flex-col gap-2" noValidate>
                    <input type="hidden" name="intent" value="flagDecision" />
                    <input type="hidden" name="flagId" value={f.id} />
                    {decisionErr?.flagId === f.id && decisionErr.error && <Notice tone="error">{backofficeErrorText(t, decisionErr.error)}</Notice>}
                    <SelectField label={t("risk.decision")} name="decision" defaultValue="resolved">
                      <option value="resolved">{t("risk.statuses.resolved")}</option>
                      <option value="dismissed">{t("risk.statuses.dismissed")}</option>
                    </SelectField>
                    <TextAreaField
                      label={t("moderation.actions.reason")}
                      name="reason"
                      required
                      rows={2}
                      maxLength={1000}
                      error={decisionErr?.flagId === f.id && decisionErr.fields?.reason ? t("backoffice.errors.reason_required") : undefined}
                    />
                    <PrimaryButton busy={busy === "flagDecision"}>{t("risk.decideSubmit")}</PrimaryButton>
                  </Form>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

      {canAct && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-primary-text">{t("risk.raise")}</summary>
          <Form method="post" className="mt-2 flex flex-col gap-2" noValidate>
            <input type="hidden" name="intent" value="flag" />
            {raiseErr?.error && <Notice tone="error">{backofficeErrorText(t, raiseErr.error)}</Notice>}
            <SelectField label={t("risk.level")} name="level" defaultValue="warning">
              {RISK_FLAG_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {t(`risk.levels.${l}`)}
                </option>
              ))}
            </SelectField>
            <TextAreaField
              label={t("moderation.actions.reason")}
              name="reason"
              required
              rows={2}
              maxLength={1000}
              hint={t("moderation.actions.noteHint")}
              error={raiseErr?.fields?.reason ? t("backoffice.errors.reason_required") : undefined}
            />
            <PrimaryButton busy={busy === "flag"}>{t("risk.raiseSubmit")}</PrimaryButton>
          </Form>
        </details>
      )}

      {flags.decided.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-muted">{t("risk.decidedHeading", { count: flags.decided.length })}</summary>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {flags.decided.map((f) => (
              <li key={f.id} className="border-b border-border pb-2 last:border-0">
                <span className="font-medium">{t(`risk.types.${f.type}`)}</span> · {t(`risk.statuses.${f.status}`)} ·{" "}
                <span className="text-muted">{t("risk.decided", { by: f.decidedBy ?? t("risk.system"), at: when(f.decidedAt!) })}</span>
                {f.reason && (
                  <span className="block text-muted">
                    {t("moderation.history.reason")} <bdi>{f.reason}</bdi>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
