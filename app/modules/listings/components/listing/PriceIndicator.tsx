import { ArrowDown, ArrowUp, Equal, type LucideIcon } from "lucide-react";
import { formatPrice, useLocale, useT } from "~/kernel";
import { confidenceBars, indicatorScale, shownClassification, type Confidence, type PriceClass, type PriceIndicatorData } from "./priceIndicator";

/** Tint and ink per classification (text on each tint is checked by theme.contrast.test.ts); the icon and the words carry the meaning. */
const CLASS_STYLE: Record<PriceClass, { tone: string; icon: LucideIcon }> = {
  within: { tone: "bg-success-tint text-success", icon: Equal },
  below: { tone: "bg-secondary-tint text-secondary", icon: ArrowDown },
  above: { tone: "bg-accent-tint text-warning", icon: ArrowUp },
};

/** The 3-bar confidence glyph (SPEC §14.3): bars that are on are solid, the rest faint; the label says the level. */
export function ConfidenceBars({ level }: { level: Confidence }) {
  const on = confidenceBars(level);
  return (
    <span aria-hidden="true" className="inline-flex h-3 items-end gap-0.5">
      {[2, 3, 4].map((h, i) => (
        <span key={h} data-bar={i < on ? "on" : "off"} className={`w-1 rounded-xs bg-current ${i < on ? "" : "opacity-30"}`} style={{ height: `${h * 3}px` }} />
      ))}
    </span>
  );
}

/**
 * The price indicator pill (SPEC §14.3, §28.2): an icon, the neutral classification and the confidence glyph with
 * its words. Without a classification (low confidence, or no range) only the confidence part shows.
 */
export function PriceIndicatorBadge({ data }: { data: PriceIndicatorData }) {
  const t = useT();
  const cls = shownClassification(data);
  const style = cls ? CLASS_STYLE[cls] : null;
  return (
    <span className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-aq-sm px-2 text-xs font-semibold ${style ? style.tone : "bg-surface text-foreground"}`}>
      {style && cls && (
        <>
          <style.icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          <span>{t(`detail.indicator.class.${cls}`)}</span>
        </>
      )}
      <span className={`inline-flex items-center gap-1 ${style ? "ms-1 border-s border-current ps-2" : ""}`}>
        <ConfidenceBars level={data.confidence} />
        <span className="font-medium">{t(`detail.indicator.confidence.${data.confidence}`)}</span>
      </span>
    </span>
  );
}

/**
 * The listing page's price indicator (SPEC §10, §28.2; designed in UI-3, data from milestone 12b): the
 * asking-price index's estimated range as a band on a track, the asking price as a marker that slides in once
 * (400 ms, off under reduced motion), the range in words, the basis line and "reference estimate, not an official
 * valuation". At `insufficient` confidence no number is shown.
 */
export function PriceIndicator({ data, asking, currency, decimals }: { data: PriceIndicatorData; asking: number; currency: string; decimals: number }) {
  const t = useT();
  const locale = useLocale();
  const money = (v: number) => formatPrice(v, currency, decimals, locale);
  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "long" }).format(new Date(data.basis.updatedAt));
  const scale = data.range && data.confidence !== "insufficient" ? indicatorScale(asking, data.range) : null;

  return (
    <section aria-labelledby="indicator-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="indicator-title" className="text-base font-semibold">
          {t("detail.indicator.title")}
        </h2>
        <span className="grow" />
        <PriceIndicatorBadge data={data} />
      </div>
      {scale && data.range ? (
        <>
          <div aria-hidden="true" className="relative h-12">
            <div className="absolute inset-x-0 top-5 h-2 rounded-full bg-border" />
            <div className="absolute top-5 h-2 rounded-full bg-success" style={{ insetInlineStart: `${scale.bandStart}%`, width: `${scale.bandEnd - scale.bandStart}%` }} />
            <div data-marker className="aqar-indicator-marker absolute top-2 h-8 w-1 rounded-full bg-foreground ltr:-translate-x-1/2 rtl:translate-x-1/2" style={{ insetInlineStart: `${scale.marker}%` }}>
              <span className="absolute -top-1 start-1/2 size-3 rounded-full border-2 border-card bg-foreground ltr:-translate-x-1/2 rtl:translate-x-1/2" />
            </div>
          </div>
          <div className="flex items-baseline justify-between gap-2 text-sm text-muted">
            <bdi className="tabular-nums">{money(scale.min)}</bdi>
            <span className="text-center">
              {t("detail.indicator.range")}{" "}
              <bdi className="font-semibold text-foreground tabular-nums">
                {money(data.range.low)} – {money(data.range.high)}
              </bdi>
            </span>
            <bdi className="tabular-nums">{money(scale.max)}</bdi>
          </div>
          <p className="sr-only">{t("detail.indicator.markerLabel", { price: money(asking) })}</p>
        </>
      ) : (
        <p className="text-sm text-muted">{t("detail.indicator.insufficient")}</p>
      )}
      <p className="text-sm text-muted">
        {t(data.basis.kind === "deals" ? "detail.indicator.basisDeals" : "detail.indicator.basisAsking", { count: data.basis.count, date })}{" "}
        {t("detail.indicator.disclaimer")}
      </p>
    </section>
  );
}
