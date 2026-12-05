import { Form, Link } from "react-router";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { formatNumber, formatPrice } from "~/kernel/utils/format";
import { backofficeErrorText, Card, Notice, PrimaryButton, TextAreaField } from "../../kernel/components/backoffice/parts";

/**
 * Review-screen tools of milestone 7d (SPEC §2.4, §9): the property identifiers with their duplicate /
 * same-building matches and DLS checks (staff only — the parcel key, DLS point and administrative price
 * are never public), the verify form, and price proposals for published listings.
 */

export interface IdentifierItem {
  id: number;
  scheme: string;
  value: string;
  parts: Record<string, string> | null;
  key: string;
  needsDlsNumbers: boolean;
  verified: boolean;
  duplicates: Array<{ id: number; status: string }>;
  duplicatesElsewhere: number;
  sameBuilding: Array<{ id: number; status: string }>;
  sameBuildingElsewhere: number;
  dls: {
    adminPricePerSqm: number;
    currency: string;
    dlsAreaSqm: number;
    point: { lng: number; lat: number };
    note: string | null;
    checkedBy: string | null;
    checkedAt: string;
    area: { listing: number; dls: number; diffPct: number; warning: boolean } | null;
    pin: { distanceM: number; warning: boolean } | null;
  } | null;
  labelAr: string;
  labelEn: string;
  partLabels: Record<string, { ar: string; en: string }>;
}

type Result = { intent: string; ok: boolean; error?: string; fields?: Record<string, string> } | undefined;

const field = "w-full rounded-lg border border-muted bg-background px-3 py-2 text-foreground focus:border-primary-text focus:outline-none focus:ring-1 focus:ring-primary-text";

/** Warnings for the top of the review screen. */
export function identifierWarnings(items: IdentifierItem[]): Array<"duplicate" | "area" | "pin" | "needsDls"> {
  const out = new Set<"duplicate" | "area" | "pin" | "needsDls">();
  for (const i of items) {
    if (i.duplicates.length || i.duplicatesElsewhere) out.add("duplicate");
    if (i.dls?.area?.warning) out.add("area");
    if (i.dls?.pin?.warning) out.add("pin");
    if (i.needsDlsNumbers) out.add("needsDls");
  }
  return [...out];
}

export function IdentifierPanel({ items, canVerify, busy, result }: { items: IdentifierItem[]; canVerify: boolean; busy: boolean; result: Result }) {
  const t = useT();
  const locale = useLocale();
  const lang = (ar: string, en: string) => (locale === "ar" ? ar : en);
  const res = result?.intent === "dls" ? result : undefined;
  return (
    <Card title={t("moderation.review.identifiers")}>
      <p className="mb-3 text-xs text-muted">{t("dls.staffOnly")}</p>
      {res?.ok && <Notice tone="success">{t("dls.saved")}</Notice>}
      <div className="flex flex-col gap-5">
        {items.map((i) => (
          <section key={i.id} aria-label={lang(i.labelAr, i.labelEn)} className="flex flex-col gap-3">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {lang(i.labelAr, i.labelEn)}
              {i.verified && <span className="text-xs font-semibold text-success">{t("moderation.review.verified")}</span>}
            </h3>
            {i.needsDlsNumbers ? (
              <p className="text-sm">
                <bdi>{i.value}</bdi> — <span className="text-error-text">{t("dls.needsNumbers")}</span>
              </p>
            ) : i.parts ? (
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {Object.entries(i.parts).map(([k, v]) => (
                  <div key={k} className="flex gap-2">
                    <dt className="text-muted">{i.partLabels[k] ? lang(i.partLabels[k]!.ar, i.partLabels[k]!.en) : k}:</dt>
                    <dd>
                      <bdi dir="auto">{v}</bdi>
                    </dd>
                  </div>
                ))}
                <div className="flex gap-2 sm:col-span-2">
                  <dt className="text-muted">{t("dls.parcelKey")}:</dt>
                  <dd>
                    <bdi dir="ltr" className="font-mono">
                      {i.key}
                    </bdi>
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm">
                <bdi>{i.value}</bdi>
              </p>
            )}

            <Matches label={t("dls.duplicates")} tone="error" items={i.duplicates} elsewhere={i.duplicatesElsewhere} />
            <Matches label={t("dls.sameBuilding")} tone="info" items={i.sameBuilding} elsewhere={i.sameBuildingElsewhere} />

            {i.dls && (
              <div className="rounded-xl border border-border bg-background p-3 text-sm">
                <p className="font-semibold">{t("dls.checkHeading")}</p>
                <dl className="mt-1 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  <div className="flex gap-2">
                    <dt className="text-muted">{t("dls.adminPrice")}:</dt>
                    <dd>
                      <bdi>{formatPrice(i.dls.adminPricePerSqm, i.dls.currency, 3, locale)}</bdi>
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted">{t("dls.dlsArea")}:</dt>
                    <dd>{t("listing.sqm", { area: formatNumber(i.dls.dlsAreaSqm, locale) })}</dd>
                  </div>
                  <div className="flex gap-2 sm:col-span-2">
                    <dt className="text-muted">{t("dls.point")}:</dt>
                    <dd>
                      <bdi dir="ltr">
                        {i.dls.point.lat.toFixed(6)}, {i.dls.point.lng.toFixed(6)}
                      </bdi>
                    </dd>
                  </div>
                </dl>
                {i.dls.area && (
                  <p className={`mt-2 ${i.dls.area.warning ? "font-semibold text-error-text" : "text-muted"}`}>
                    {t(i.dls.area.warning ? "dls.areaWarning" : "dls.areaOk", {
                      listing: formatNumber(i.dls.area.listing, locale),
                      dls: formatNumber(i.dls.area.dls, locale),
                      pct: formatNumber(i.dls.area.diffPct, locale),
                    })}
                  </p>
                )}
                {i.dls.pin && (
                  <p className={`mt-1 ${i.dls.pin.warning ? "font-semibold text-error-text" : "text-muted"}`}>
                    {t(i.dls.pin.warning ? "dls.pinWarning" : "dls.pinOk", { distance: formatNumber(i.dls.pin.distanceM, locale) })}
                  </p>
                )}
                <p className="mt-2 text-xs text-muted">{t("dls.checkedBy", { name: i.dls.checkedBy ?? "—", date: new Date(i.dls.checkedAt).toLocaleDateString(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB") })}</p>
                {i.dls.note && <p className="mt-1 whitespace-pre-line text-xs">{i.dls.note}</p>}
              </div>
            )}

            {canVerify && !i.needsDlsNumbers && (
              <details className="rounded-xl border border-border p-3" open={res && !res.ok ? true : undefined}>
                <summary className="cursor-pointer text-sm font-semibold">{t(i.dls ? "dls.recheck" : "dls.verify")}</summary>
                <Form method="post" className="mt-3 grid gap-3 sm:grid-cols-2" noValidate>
                  <input type="hidden" name="intent" value="dls" />
                  <input type="hidden" name="identifierId" value={i.id} />
                  <p className="text-xs text-muted sm:col-span-2">{t("dls.manualNote")}</p>
                  {res && !res.ok && <Notice tone="error">{backofficeErrorText(t, res.error ?? Object.values(res.fields ?? {})[0] ?? "invalid_input")}</Notice>}
                  <NumberField name="adminPricePerSqm" label={t("dls.adminPriceInput")} />
                  <NumberField name="dlsAreaSqm" label={t("dls.dlsAreaInput")} />
                  <NumberField name="lat" label={t("dls.lat")} />
                  <NumberField name="lng" label={t("dls.lng")} />
                  <div className="sm:col-span-2">
                    <TextAreaField label={t("dls.note")} name="note" maxLength={500} />
                  </div>
                  <div className="sm:col-span-2">
                    <PrimaryButton busy={busy}>{t("dls.save")}</PrimaryButton>
                  </div>
                </Form>
              </details>
            )}
          </section>
        ))}
      </div>
    </Card>
  );
}

function NumberField({ name, label }: { name: string; label: string }) {
  const id = `dls-${name}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} name={name} inputMode="decimal" dir="ltr" required className={`${field} text-start`} />
    </div>
  );
}

function Matches({ label, tone, items, elsewhere }: { label: string; tone: "error" | "info"; items: Array<{ id: number; status: string }>; elsewhere: number }) {
  const t = useT();
  const locale = useLocale();
  if (!items.length && !elsewhere) return null;
  return (
    <div className={`text-sm ${tone === "error" ? "text-error-text" : ""}`}>
      <span className="font-semibold">{label}:</span>{" "}
      {items.map((m, n) => (
        <span key={m.id}>
          {n > 0 && ", "}
          <Link to={`/${locale}/backoffice/listings/${m.id}`} className="underline">
            #{m.id}
          </Link>{" "}
          ({t(`moderation.statuses.${m.status}`)})
        </span>
      ))}
      {elsewhere > 0 && <span>{`${items.length ? " · " : ""}${t("dls.elsewhere", { count: elsewhere })}`}</span>}
    </div>
  );
}

export interface ProposalItem {
  id: number;
  oldPrice: number;
  proposedPrice: number;
  currency: string;
  currencyDecimals: number;
  reason: string;
  status: string;
  createdAt: string;
}

/** Price proposals for a published listing: the price is the commission base, so staff propose and the lister decides. */
export function PriceProposalPanel({ proposals, busy, result }: { proposals: ProposalItem[]; busy: boolean; result: Result }) {
  const t = useT();
  const locale = useLocale();
  const res = result?.intent === "propose" ? result : undefined;
  return (
    <Card title={t("proposals.title")}>
      <p className="mb-3 text-sm text-muted">{t("proposals.hint")}</p>
      {res?.ok && <Notice tone="success">{t("proposals.sent")}</Notice>}
      {proposals.length > 0 && (
        <ul className="mb-3 flex flex-col gap-2 text-sm">
          {proposals.map((p) => (
            <li key={p.id} className="rounded-lg border border-border p-2">
              <bdi>{formatPrice(p.oldPrice, p.currency, p.currencyDecimals, locale)}</bdi> → <bdi>{formatPrice(p.proposedPrice, p.currency, p.currencyDecimals, locale)}</bdi> ·{" "}
              <span className="font-semibold">{t(`proposals.status.${p.status}`)}</span>
              <p className="mt-1 whitespace-pre-line text-xs text-muted">{p.reason}</p>
            </li>
          ))}
        </ul>
      )}
      <Form method="post" className="flex flex-col gap-3" noValidate>
        <input type="hidden" name="intent" value="propose" />
        {res && !res.ok && <Notice tone="error">{backofficeErrorText(t, res.error ?? Object.values(res.fields ?? {})[0] ?? "invalid_input")}</Notice>}
        <NumberField name="price" label={t("proposals.newPrice")} />
        <TextAreaField label={t("proposals.reason")} name="reason" required maxLength={500} />
        <PrimaryButton busy={busy}>{t("proposals.send")}</PrimaryButton>
      </Form>
    </Card>
  );
}
