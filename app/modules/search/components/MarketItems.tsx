import { Bookmark, Layers, ListCollapse, Maximize2, ScrollText } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { Button, buttonClasses, cx, IconButton, useT } from "~/kernel";
import { isReady, MAP_LAYERS, type NotYetFeature } from "~/modules/search/notYet";

/** For tests: show a not-yet feature anyway, to check how it looks once its milestone ships. */
type Ready = Partial<Record<NotYetFeature, boolean>>;

/**
 * Expand-map button (desktop, SPEC §5.7): folds the list pane away so the map fills the width. Lives in the list
 * head; when the list is folded, `ShowListButton` on the map brings it back. A browser preference only.
 */
export function ExpandMapButton({ onExpand }: { onExpand(): void }) {
  const t = useT();
  return (
    // Desktop only: the wrapper hides it below lg (IconButton's own inline-flex would win over a `hidden` on it).
    <span className="hidden shrink-0 lg:contents">
      <IconButton label={t("map.hideList")} onClick={onExpand} className="shrink-0 border border-input-border bg-card" data-expand-map>
        <Maximize2 aria-hidden="true" className="size-4" strokeWidth={1.75} />
      </IconButton>
    </span>
  );
}

/** On the map while the list is folded (desktop): brings the list pane back. */
export function ShowListButton({ onShow, count }: { onShow(): void; count: string }) {
  const t = useT();
  return (
    <Button variant="secondary" size="sm" pill onClick={onShow} className="shadow-md" data-show-list>
      <ListCollapse aria-hidden="true" className="size-4" strokeWidth={1.75} />
      {t("map.showList")}
      <span className="text-muted">· {count}</span>
    </Button>
  );
}

/**
 * Layers control (SPEC §5.7): what is drawn over the basemap. Until milestone 12d it would hold only "Area outlines
 * and names", so it is hidden (`MAP_LAYERS` has one entry); no satellite layer in phase 1.
 */
export function LayersControl({ outlines, onOutlines, layers = MAP_LAYERS }: { outlines: boolean; onOutlines(on: boolean): void; layers?: readonly string[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (layers.length < 2) return null;
  return (
    <div className="relative" data-layers-control>
      <IconButton label={t("map.layers.title")} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="border border-border bg-card shadow-md">
        <Layers aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </IconButton>
      {open && (
        <div id={id} className="absolute end-0 top-full z-30 mt-2 flex w-60 flex-col gap-2 rounded-aq-lg border border-border bg-card p-3 text-sm shadow-lg">
          <p className="font-semibold">{t("map.layers.title")}</p>
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
            <span>{t("map.layers.outlines")}</span>
            <input type="checkbox" name="layerOutlines" checked={outlines} onChange={(e) => onOutlines(e.target.checked)} className="size-4 accent-primary" />
          </label>
        </div>
      )}
    </div>
  );
}

/**
 * "Save this search" (SPEC §5.7, §33.1): saves the current map state. A visitor who is not logged in goes to login
 * and comes back to the same state. Hidden until milestone 8 (`NOT_YET.saveSearch`).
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
