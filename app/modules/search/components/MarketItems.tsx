import { Bookmark, Layers, ScrollText } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button, buttonClasses, cx, IconButton, useLocale, useT } from "~/kernel";
import type { ClientFeatureFlags } from "~/kernel/shared";
import { isReady, MAP_LAYERS } from "~/modules/search/notYet";

/** For tests: show a not-yet feature anyway, to check how it looks once its milestone ships. */
/** The root loader's flags (`useRootData()?.flags`); absent: hidden. */
type Ready = ClientFeatureFlags;

/**
 * Layers control (SPEC §5.7): what is drawn over the basemap: "Area outlines and names" and "Prices in the pins"
 * (`MAP_LAYERS`); hidden while it would hold a single entry. No satellite layer in phase 1.
 */
export function LayersControl({
  outlines,
  onOutlines,
  prices = true,
  onPrices,
  layers = MAP_LAYERS,
  rail = false,
  extra,
}: {
  outlines: boolean;
  onOutlines(on: boolean): void;
  prices?: boolean;
  onPrices?(on: boolean): void;
  layers?: readonly string[];
  /** In the map's control rail (SPEC §14.12): the rail's button size, the panel opens beside the rail. */
  rail?: boolean;
  /** Shown at the end of the panel (the map guide on phones, where it has no button of its own). */
  extra?: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const id = useId();
  const locale = useLocale();
  if (layers.length < 2) return null;
  return (
    <div className="relative" data-layers-control>
      {rail ? (
        <IconButton size="rail" tone="onMap" label={t("map.layers.title")} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Layers aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </IconButton>
      ) : (
        <IconButton label={t("map.layers.title")} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="border border-border bg-card shadow-md">
          <Layers aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </IconButton>
      )}
      {open && (
        <div
          id={id}
          dir={locale === "ar" ? "rtl" : "ltr"}
          className={`absolute z-30 flex w-60 flex-col gap-2 rounded-aq-lg border border-border bg-card p-3 text-sm shadow-lg ${rail ? "start-full top-0 ms-2" : "end-0 top-full mt-2"}`}
        >
          <p className="font-semibold">{t("map.layers.title")}</p>
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
            <span>{t("map.layers.outlines")}</span>
            <input type="checkbox" name="layerOutlines" checked={outlines} onChange={(e) => onOutlines(e.target.checked)} className="size-4 accent-primary" />
          </label>
          {layers.includes("prices") && onPrices && (
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
              <span>{t("map.layers.prices")}</span>
              <input type="checkbox" name="layerPrices" checked={prices} onChange={(e) => onPrices(e.target.checked)} className="size-4 accent-primary" />
            </label>
          )}
          {extra}
        </div>
      )}
    </div>
  );
}

/**
 * "Save this search" (SPEC §5.7, §33.1): saves the current map state. A visitor who is not logged in goes to login
 * and comes back to the same state. Hidden while the `alerts` flag is off (its milestone 8 is not built yet).
 */
export function SaveSearchButton({ signedIn, loginHref, onSave, ready }: { signedIn: boolean; loginHref: string; onSave?(): void; ready?: Ready }) {
  const t = useT();
  if (!isReady("saveSearch", ready)) return null;
  const content = (
    <>
      <Bookmark aria-hidden="true" className="size-4" strokeWidth={1.75} />
      {t("map.saveSearch")}
    </>
  );
  if (!signedIn) {
    return (
      <Link to={loginHref} className={buttonClasses({ variant: "secondary", size: "sm", className: "shrink-0" })} data-save-search>
        {content}
      </Link>
    );
  }
  return onSave ? (
    <Button variant="secondary" size="sm" onClick={onSave} className="shrink-0" data-save-search>
      {content}
    </Button>
  ) : null;
}

export type ListTab = "available" | "closed";

/** "Available | Closed prices" above the list (SPEC §5.7). Hidden, with the panel, until milestone 12b. */
export function ListTabs({ tab, onTab, ready }: { tab: ListTab; onTab(tab: ListTab): void; ready?: Ready }) {
  const t = useT();
  if (!isReady("closedPrices", ready)) return null;
  const tabs: ListTab[] = ["available", "closed"];
  return (
    <div role="tablist" aria-label={t("list.tabs.label")} className="flex gap-1 rounded-full bg-surface p-1" data-list-tabs>
      {tabs.map((k) => (
        <Button
          key={k}
          role="tab"
          aria-selected={tab === k}
          variant={tab === k ? "secondary" : "ghost"}
          size="sm"
          pill
          onClick={() => onTab(k)}
          className={cx("flex-1", tab === k && "shadow-sm")}
        >
          {t(`list.tabs.${k}`)}
        </Button>
      ))}
    </div>
  );
}

/**
 * Aggregated closed prices for the area in view (SPEC §5.7, §28.2): the count, the median price per m² and the
 * period, from verified final prices and approved reference deals only. Never an individual deal. Below the
 * minimum (5 deals from 2 offices, or 5 verified final prices, in 12 months) it says "insufficient data" and
 * shows no number. Milestone 12b supplies `summary`; until then the tab is hidden.
 */
export interface ClosedPricesSummary {
  deals: number;
  /** Already formatted with the country's currency and decimals. */
  medianPpm2: string;
  /** "Jan–Dec 2026". */
  period: string;
  /** Last update, formatted. */
  updated: string;
}

export function ClosedPricesPanel({ summary }: { summary: ClosedPricesSummary | null }) {
  const t = useT();
  return (
    <div role="tabpanel" className="flex flex-col gap-3 rounded-aq-lg border border-border bg-card p-4" data-closed-prices>
      <p className="flex items-center gap-2 font-semibold">
        <ScrollText aria-hidden="true" className="size-5 shrink-0 text-primary-text" strokeWidth={1.75} />
        {t("list.closed.title")}
      </p>
      {summary ? (
        <>
          <p className="text-2xl font-bold tabular-nums">{t("list.closed.median", { value: summary.medianPpm2 })}</p>
          <p className="text-sm text-muted">{t("list.closed.basis", { count: summary.deals, date: summary.updated })}</p>
          <p className="text-sm text-muted">{t("list.closed.period", { period: summary.period })}</p>
        </>
      ) : (
        <p className="text-sm text-muted" data-insufficient>
          {t("list.closed.insufficient")}
        </p>
      )}
      <p className="text-xs text-muted">{t("list.closed.disclaimer")}</p>
    </div>
  );
}
