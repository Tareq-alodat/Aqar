import { ArrowLeft, Expand, House, Info, KeyRound, LocateFixed, Maximize2, Minimize2, PenLine, Repeat, Search, X } from "lucide-react";
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { Link } from "react-router";
import { Button, buttonClasses, IconButton, joinList, selectClasses, TextButton, useLocale, useT } from "~/kernel";
import type { CountrySlug } from "~/kernel/shared";
import type { BBox } from "~/kernel/shared";
import { useMapUi } from "~/modules/search/mapUiStore";
import type { AreaSummary } from "./types";

const panel = "rounded-xl border border-border bg-surface/95 shadow-lg backdrop-blur";

export interface Crumb {
  key: string;
  label: string;
  bbox: BBox | null;
}

/**
 * Consecutive parts with the same name collapse into one, keeping the deeper
 * one ("الأردن › عمان › عمان › خلدا" → "الأردن › عمان › خلدا": Amman
 * governorate and Amman city).
 */
export function collapseCrumbs(crumbs: Crumb[]): Crumb[] {
  return crumbs.filter((c, i) => i === crumbs.length - 1 || c.label !== crumbs[i + 1]!.label);
}

/**
 * Address path of the area in view (SPEC §5.2 drill-down):
 * country › governorate › city › area; each part zooms back out to it.
 * Below md only the last two parts show, with a back button to the part
 * before them, so the pill stays small over the map.
 */
export function AreaPath({ country, countryBBox, path, plain = false }: { country: CountrySlug; countryBBox: BBox | null; path: AreaSummary[]; plain?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const fitTo = useMapUi((s) => s.fitTo);
  const crumbs = collapseCrumbs([
    { key: "country", label: t(`countries.${country}`), bbox: countryBBox },
    ...path.map((a) => ({ key: String(a.id), label: locale === "ar" ? a.nameAr : a.nameEn, bbox: a.bbox })),
  ]);
  // Below md: the part before the last two, for the back button.
  const before = crumbs.length > 2 ? crumbs[crumbs.length - 3]! : null;
  return (
    // `plain`: the results list's head (desktop), without the floating panel look.
    <nav aria-label={t("map.path")} className={`${plain ? "" : `${panel} px-2 py-1 md:px-3 md:py-1.5`} flex max-w-full items-center gap-1 overflow-x-auto`}>
      {before?.bbox && (
        <IconButton size="xs" onClick={() => fitTo(before.bbox!)} label={t("map.pathBack", { area: before.label })} className="md:hidden">
          <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        </IconButton>
      )}
      <ol className="flex items-center gap-1.5 whitespace-nowrap text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          const hiddenOnPhone = i < crumbs.length - 2 ? "max-md:hidden" : "";
          return (
            <li key={c.key} className={`flex items-center gap-1.5 ${hiddenOnPhone}`}>
              {i > 0 && (
                <span aria-hidden="true" className={`text-muted ${i === crumbs.length - 2 ? "max-md:hidden" : ""}`}>
                  ›
                </span>
              )}
              {last || !c.bbox ? (
                <span aria-current={last ? "location" : undefined} className={last ? "font-semibold" : "text-muted"}>
                  {c.label}
                </span>
              ) : (
                <TextButton tone="muted" onClick={() => fitTo(c.bbox!)} className="font-normal">
                  {c.label}
                </TextButton>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * What the governorate/city dropdowns show (SPEC §5.2), one source of truth with the breadcrumb: the area filter's
 * governorate and city when `area=` is set, else those of the view's address path (`viewPath`, the breadcrumb's path).
 * A wide view (an empty path) shows "All governorates". Showing the view's place applies no filter.
 */
export function jumpSelection(areas: readonly AreaSummary[], selectedPath: readonly AreaSummary[] | null, viewPath: readonly AreaSummary[]) {
  const top = areas[0]?.level;
  const governorates = areas.filter((a) => a.level === top);
  const path = selectedPath?.length ? selectedPath : viewPath;
  const inPath = path.find((p) => p.level === top);
  const governorate = inPath && governorates.find((g) => g.id === inPath.id);
  const cities = governorate ? areas.filter((a) => a.level !== top && a.parentId === governorate.id) : [];
  const inCities = path.find((p) => p.level !== top && cities.some((c) => c.id === p.id));
  const city = inCities && cities.find((c) => c.id === inCities.id);
  return { top, governorates, governorate, cities, city, fromFilter: Boolean(selectedPath?.length) };
}

/**
 * Governorate/city dropdowns (SPEC §5.2): choosing one filters results to that area (`area=`) and fits the map to it.
 * They show the place of `jumpSelection` (the filter, else the view, like the breadcrumb). "All governorates" clears
 * the filter (`onArea(null)`; with no filter set the page zooms out to the country), "All cities" keeps only the
 * governorate.
 */
export function JumpTo({
  areas,
  selectedPath,
  viewPath,
  onArea,
  plain = false,
}: {
  areas: AreaSummary[];
  selectedPath: AreaSummary[] | null;
  viewPath: AreaSummary[];
  onArea(path: AreaSummary[] | null): void;
  plain?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const { top, governorates, governorate, cities, city } = jumpSelection(areas, selectedPath, viewPath);
  const name = (a: AreaSummary) => (locale === "ar" ? a.nameAr : a.nameEn);
  const byName = (a: AreaSummary, b: AreaSummary) => name(a).localeCompare(name(b), locale);
  const chooseGovernorate = (id: string) => {
    const g = governorates.find((a) => String(a.id) === id);
    onArea(g ? [g] : null);
  };
  const chooseCity = (id: string) => {
    const c = cities.find((a) => String(a.id) === id);
    if (governorate) onArea(c ? [governorate, c] : [governorate]);
  };
  const select = selectClasses("max-w-40");
  const govId = useId();
  const cityId = useId();
  return (
    <div className={`${plain ? "" : `${panel} px-2 py-1.5`} flex items-center gap-2`} role="group" aria-label={t("map.jumpTo")}>
      <select id={govId} name="jumpGovernorate" aria-label={t("map.governorate")} value={governorate?.id ?? ""} onChange={(e) => chooseGovernorate(e.target.value)} className={select}>
        <option value="">{top === "state" ? t("map.allStates") : t("map.allGovernorates")}</option>
        {[...governorates].sort(byName).map((a) => (
          <option key={a.id} value={a.id}>
            {name(a)}
          </option>
        ))}
      </select>
      {cities.length > 0 && (
        <select id={cityId} name="jumpCity" aria-label={t("map.city")} value={city?.id ?? ""} onChange={(e) => chooseCity(e.target.value)} className={select}>
          <option value="">{cities[0]?.level === "area" ? t("map.allAreas") : t("map.allCities")}</option>
          {[...cities].sort(byName).map((a) => (
            <option key={a.id} value={a.id}>
              {name(a)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/**
 * The selected area as a removable chip: "الزرقاء ×" for the area filter, «في عمّان ×» for an area the search box
 * jumped to (`jump`, SPEC §5.6), which is dropped when the map leaves it.
 */
export function AreaChip({ area, onRemove, jump = false }: { area: AreaSummary; onRemove(): void; jump?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const label = locale === "ar" ? area.nameAr : area.nameEn;
  return (
    <span className="inline-flex max-w-56 shrink-0 items-center gap-1 rounded-full border border-primary bg-primary/10 py-1 ps-3 pe-1 text-sm font-medium text-primary-text">
      <span className="truncate" data-area-chip={jump ? "jump" : "filter"} title={t("map.areaChip", { area: label })}>
        {jump ? t("map.areaJumpChip", { area: label }) : label}
      </span>
      <IconButton size="xs" onClick={onRemove} label={t(jump ? "map.removeAreaJump" : "map.removeArea", { area: label })} className="text-primary-text hover:bg-primary/15">
        <X aria-hidden="true" className="size-4" />
      </IconButton>
    </span>
  );
}

/**
 * The map's toolbar strip (SPEC §5.2, §14.12): its own row above the map canvas, inside the map card, so nothing but
 * the map's own controls floats over the map. Inline start: the jump-to dropdowns and draw area (while drawing:
 * cancel and the hint; with a drawn area: clear and re-center). Inline end: the "search as I move" switch, always
 * visible. Up to 680 px the row wraps, draw area is an icon button and the switch has a short label.
 */
export function MapToolbarStrip({
  jumpTo,
  hasPolygon,
  onClearPolygon,
  onRecenterPolygon,
}: {
  /** The governorate / city dropdowns. */
  jumpTo: ReactNode;
  hasPolygon: boolean;
  onClearPolygon(): void;
  /** Fits the map to the drawn polygon again (after a pan or zoom away); the search does not change. */
  onRecenterPolygon(): void;
}) {
  const t = useT();
  const drawing = useMapUi((s) => s.drawing);
  const setDrawing = useMapUi((s) => s.setDrawing);
  const searchAsMove = useMapUi((s) => s.searchAsMove);
  const setSearchAsMove = useMapUi((s) => s.setSearchAsMove);
  const checkboxId = useId();
  // Up to 680 px a label shows only to screen readers (the button keeps its name) and the icon stays.
  const phoneSr = "max-[680px]:sr-only";

  return (
    <div data-map-toolbar className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-card px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {jumpTo}
        {hasPolygon ? (
          <>
            <Button size="sm" pill onClick={onClearPolygon}>
              {t("map.clearArea")}
            </Button>
            <Button size="sm" pill variant="ghost" onClick={onRecenterPolygon} data-recenter-area>
              <LocateFixed aria-hidden="true" className="size-4" strokeWidth={1.75} />
              {t("map.recenterArea")}
            </Button>
          </>
        ) : drawing ? (
          <>
            <Button size="sm" pill variant="secondary" onClick={() => setDrawing(false)}>
              {t("map.cancelDraw")}
            </Button>
            <p className="text-xs text-muted">{t("map.drawHint")}</p>
          </>
        ) : (
          <Button size="sm" pill variant="secondary" onClick={() => setDrawing(true)} className="max-[680px]:size-11 max-[680px]:px-0">
            <PenLine aria-hidden="true" className="size-4" strokeWidth={1.75} />
            <span className={phoneSr}>{t("map.drawArea")}</span>
          </Button>
        )}
      </div>
      <label htmlFor={checkboxId} className="ms-auto flex min-h-9 shrink-0 cursor-pointer items-center gap-2 text-sm font-medium">
        <span className="max-[680px]:hidden">{t("map.searchAsMove")}</span>
        <span className="hidden max-[680px]:inline">{t("map.searchAsMoveShort")}</span>
        {/* A switch: the native checkbox (name searchAsMove) drawn as a track and thumb; logical, so it mirrors. */}
        <span className="relative inline-flex">
          <input
            id={checkboxId}
            name="searchAsMove"
            type="checkbox"
            role="switch"
            checked={searchAsMove}
            onChange={(e) => setSearchAsMove(e.target.checked)}
            className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0"
          />
          <span
            aria-hidden="true"
            className="h-6 w-10 rounded-full border-2 border-input-border bg-surface transition-colors duration-150 peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring motion-reduce:transition-none"
          />
          <span
            aria-hidden="true"
            className="absolute start-1 top-1 size-4 rounded-full bg-input-border transition-transform duration-150 peer-checked:bg-on-primary peer-checked:ltr:translate-x-4 peer-checked:rtl:-translate-x-4 motion-reduce:transition-none"
          />
        </span>
      </label>
    </div>
  );
}

/**
 * "Search this area" (SPEC §5.2): at the map's top centre, just under the toolbar strip, never over the lower part of
 * the map.
 * Shown only while "search as I move" is off and the user has moved the view since the last search; until then the
 * pins and the list still show the previous search.
 */
export function SearchThisArea({ onClick }: { onClick(): void }) {
  const t = useT();
  return (
    <Button size="sm" pill onClick={onClick} data-stale-results className="pointer-events-auto shadow-lg">
      <Search aria-hidden="true" className="size-4" strokeWidth={1.75} />
      {t("map.searchThisArea")}
    </Button>
  );
}

/** Gentle status messages (429, load errors, invalid drawing); clears itself. */
/**
 * "Near me" outside every active country (SPEC §5.6): where AQAR is available, with a link to each country's map.
 * Country names come from the settings (`countries.name_ar` / `name_en`).
 */
export function NearUnavailable({ countries, onDismiss }: { countries: Array<{ slug: string; nameAr: string; nameEn: string }>; onDismiss(): void }) {
  const t = useT();
  const locale = useLocale();
  const name = (c: { nameAr: string; nameEn: string }) => (locale === "ar" ? c.nameAr : c.nameEn);
  return (
    <div role="alert" data-testid="near-unavailable" className={`${panel} pointer-events-auto mx-auto flex max-w-sm flex-col gap-3 px-4 py-3 text-sm`}>
      <p>{t("map.nearUnavailable", { countries: joinList(countries.map(name), locale) })}</p>
      <div className="flex flex-wrap items-center gap-2">
        {countries.map((c) => (
          <Link key={c.slug} to={`/${locale}/${c.slug}/map`} onClick={onDismiss} className={buttonClasses({ size: "sm" })}>
            {t("map.countryMap", { country: name(c) })}
          </Link>
        ))}
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          {t("map.dismiss")}
        </Button>
      </div>
    </div>
  );
}

export function Notice() {
  const t = useT();
  const notice = useMapUi((s) => s.notice);
  const setNotice = useMapUi((s) => s.setNotice);
  useEffect(() => {
    if (notice !== null && notice !== "rate_limited") {
      const id = window.setTimeout(() => setNotice(null), 6000);
      return () => window.clearTimeout(id);
    }
  }, [notice, setNotice]);
  const messages: Record<NonNullable<typeof notice>, string> = {
    rate_limited: t("map.rateLimited"),
    load_error: t("map.loadError"),
    draw_invalid: t("map.drawInvalid"),
    geo_denied: t("map.geoDenied"),
    geo_unavailable: t("map.geoUnavailable"),
    near_cleared_by_area: t("map.nearClearedByArea"),
    area_cleared_by_near: t("map.areaClearedByNear"),
    tiles_failed: t("map.tilesFailed"),
  };
  const text = notice ? messages[notice] : "";
  return (
    <div role="status" aria-live="polite" className="pointer-events-none flex justify-center">
      {text && <p className={`${panel} pointer-events-auto max-w-sm px-4 py-2 text-center text-sm`}>{text}</p>}
    </div>
  );
}

/**
 * Expand / collapse the map (the warm redesign, from md): expanded, the map takes the full width and the list follows
 * below it. A browser preference (`listCollapsed` in the map UI store). The control rail's full-screen slot from md.
 */
export function ExpandMapToggle({ expanded, onExpanded }: { expanded: boolean; onExpanded(expanded: boolean): void }) {
  const t = useT();
  return (
    <IconButton
      size="rail"
      tone="onMap"
      label={t(expanded ? "mapTools.collapse" : "mapTools.expand")}
      aria-pressed={expanded}
      onClick={() => onExpanded(!expanded)}
      className="max-md:hidden"
      data-expand-map
    >
      {expanded ? <Minimize2 aria-hidden="true" className="size-5" strokeWidth={1.75} /> : <Maximize2 aria-hidden="true" className="size-5" strokeWidth={1.75} />}
    </IconButton>
  );
}

const noSubscribe = () => () => undefined;
const onFullscreenChange = (cb: () => void) => {
  document.addEventListener("fullscreenchange", cb);
  return () => document.removeEventListener("fullscreenchange", cb);
};

/**
 * Full screen for the map card (strip and map) below md, where the map already takes the full width: the browser's
 * Fullscreen API, shown only where the browser offers it for an element (not on iPhone Safari).
 */
export function MapFullscreenToggle({ target }: { target: RefObject<HTMLElement | null> }) {
  const t = useT();
  // Read from the browser (false on the server, so the first paint matches and the button appears after hydration).
  const supported = useSyncExternalStore(noSubscribe, () => Boolean(document.fullscreenEnabled), () => false);
  const active = useSyncExternalStore(
    onFullscreenChange,
    () => document.fullscreenElement !== null && document.fullscreenElement === target.current,
    () => false,
  );
  if (!supported) return null;
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void target.current?.requestFullscreen().catch(() => undefined);
  };
  return (
    <IconButton size="rail" tone="onMap" label={t(active ? "map.controls.exitFullscreen" : "map.controls.fullscreen")} aria-pressed={active} onClick={toggle} className="md:hidden" data-map-fullscreen>
      {active ? <Minimize2 aria-hidden="true" className="size-5" strokeWidth={1.75} /> : <Maximize2 aria-hidden="true" className="size-5" strokeWidth={1.75} />}
    </IconButton>
  );
}

/** The map legend's entries: each marker by its shape and glyph (the type is never told by colour alone). */
export function LegendList({ className = "" }: { className?: string }) {
  const t = useT();
  const swatch = "flex size-6 shrink-0 items-center justify-center";
  return (
    <ul data-map-legend className={`flex flex-col gap-2 text-sm ${className}`}>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className={`${swatch} rounded-full bg-sale text-on-primary`}>
          <House className="size-3.5" strokeWidth={2} />
        </span>
        {t("map.legend.sale")}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className={`${swatch} rounded-aq-xs border-2 border-rent bg-card text-rent`}>
          <KeyRound className="size-3.5" strokeWidth={2} />
        </span>
        {t("map.legend.rent")}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className={`${swatch} rounded-aq-xs border-2 border-ink bg-exchange text-on-accent`}>
          <Repeat className="size-3.5" strokeWidth={2} />
        </span>
        {t("map.legend.exchange")}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className={`${swatch} rounded-full bg-cluster`} />
        {t("map.legend.cluster")}
      </li>
    </ul>
  );
}

/**
 * The map guide (SPEC §14.10 UI-2, §14.12): an icon in the control rail ("دليل الخريطة" as its name), opening the legend
 * as a popover beside the rail. Up to 680 px it has no button: the guide is inside the layers panel.
 */
export function MapLegend() {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="relative max-[680px]:hidden">
      <IconButton size="rail" tone="onMap" label={t("map.legend.title")} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-map-guide>
        <Info aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </IconButton>
      {open && (
        <div id={id} dir={locale === "ar" ? "rtl" : "ltr"} className={`${panel} absolute start-full top-0 z-30 ms-2 w-max bg-card px-3 py-2.5`}>
          <p className="mb-2 text-sm font-semibold">{t("map.legend.title")}</p>
          <LegendList />
        </div>
      )}
    </div>
  );
}

/**
 * The 2 px progress line under the filter bar while the map loads (SPEC §14.3). It grows toward 90 % while loading
 * and completes when done; it never loops, and under reduced motion it only appears and disappears.
 */
export function ProgressLine({ active }: { active: boolean }) {
  return (
    <div aria-hidden="true" className="pointer-events-none relative h-0.5 w-full overflow-hidden">
      <div
        data-progress={active ? "loading" : "done"}
        className={`absolute inset-y-0 start-0 bg-primary motion-reduce:transition-none ${
          active ? "w-[90%] opacity-100 transition-[width] duration-[2000ms] ease-out" : "w-full opacity-0 transition-[width,opacity] duration-300"
        }`}
      />
    </div>
  );
}

/** No results in the map view (design State-Empty): a small card over the map with a button that zooms out. */
export function EmptyMapCard({ onZoomOut }: { onZoomOut(): void }) {
  const t = useT();
  return (
    <div data-empty-map className={`${panel} pointer-events-auto flex flex-col items-center gap-3 bg-card px-5 py-4 text-center text-sm`}>
      <p>{t("map.emptyMap")}</p>
      <Button variant="secondary" size="sm" onClick={onZoomOut}>
        <Expand aria-hidden="true" className="size-4" strokeWidth={1.75} />
        {t("map.zoomOut")}
      </Button>
    </div>
  );
}
