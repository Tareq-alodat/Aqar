import { ArrowLeft, Expand, House, Info, KeyRound, LocateFixed, Maximize2, Minimize2, PenLine, PencilRuler, Repeat, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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
 * Below md: the jump dropdowns and the draw / "search as I move" controls
 * behind one icon button, opening a small menu (closes on Escape, outside
 * click or after a choice), so they do not cover the pins.
 */
export function MapToolsMenu({ children }: { children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <IconButton aria-expanded={open} aria-controls={menuId} label={t("map.tools")} onClick={() => setOpen((o) => !o)} className={`border border-border bg-surface/95 shadow-lg backdrop-blur ${open ? "text-primary-text" : ""}`}>
        <PencilRuler aria-hidden="true" className="size-5" />
      </IconButton>
      {open && (
        <div id={menuId} className="absolute start-0 top-11 z-20 flex w-max max-w-[calc(100vw-1.5rem)] flex-col gap-2">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * Governorate/city dropdowns (SPEC §5.2): choosing one filters results to that
 * area (`area=`) and fits the map to it. They show the selected area's
 * governorate and city (one source of truth with the chip and the filters);
 * "All governorates" clears the filter, "All cities" keeps only the governorate.
 */
export function JumpTo({ areas, selectedPath, onArea }: { areas: AreaSummary[]; selectedPath: AreaSummary[] | null; onArea(path: AreaSummary[] | null): void }) {
  const t = useT();
  const locale = useLocale();
  const top = areas[0]?.level;
  const governorates = areas.filter((a) => a.level === top);
  const governorate = selectedPath?.find((p) => p.level === top);
  const cities = governorate ? areas.filter((a) => a.level !== top && a.parentId === governorate.id) : [];
  const city = selectedPath?.find((p) => p.level !== top && cities.some((c) => c.id === p.id));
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
    <div className={`${panel} flex items-center gap-2 px-2 py-1.5`} role="group" aria-label={t("map.jumpTo")}>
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
 * Draw / clear / re-center area and the "search as I move" switch in one pill (SPEC §14.10 UI-2, §5.2), below the jump-to dropdowns from xl;
 * below md the same controls sit in the tools menu. The draw hint shows under it; "Search this area" is the page's
 * own button at the map's top centre (SearchThisArea).
 */
export function MapToolbar({
  hasPolygon,
  onClearPolygon,
  onRecenterPolygon,
  show = "all",
}: {
  hasPolygon: boolean;
  onClearPolygon(): void;
  /** Fits the map to the drawn polygon again (after a pan or zoom away); the search does not change. */
  onRecenterPolygon(): void;
  /** "controls": the draw / search-as-I-move panel only (mobile menu); "prompts": only what must stay visible
   *  (draw hint and cancel, clear and re-center area) outside that menu; "all": both (md and up). */
  show?: "all" | "controls" | "prompts";
}) {
  const t = useT();
  const drawing = useMapUi((s) => s.drawing);
  const setDrawing = useMapUi((s) => s.setDrawing);
  const searchAsMove = useMapUi((s) => s.searchAsMove);
  const setSearchAsMove = useMapUi((s) => s.setSearchAsMove);
  const checkboxId = useId();
  const controls = show !== "prompts";
  const prompts = show !== "controls";

  return (
    <div className="flex flex-col items-start gap-2">
      {prompts && !controls && (hasPolygon || drawing) && (
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant={hasPolygon ? "primary" : "secondary"} onClick={hasPolygon ? onClearPolygon : () => setDrawing(false)} className="shadow-lg">
            {t(hasPolygon ? "map.clearArea" : "map.cancelDraw")}
          </Button>
          {hasPolygon && (
            <Button size="sm" variant="secondary" onClick={onRecenterPolygon} data-recenter-area className="shadow-lg">
              <LocateFixed aria-hidden="true" className="size-4" strokeWidth={1.75} />
              {t("map.recenterArea")}
            </Button>
          )}
        </div>
      )}
      {controls && (
        <div data-map-pill className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-full border border-border bg-card/95 p-1 shadow-md backdrop-blur">
          {!hasPolygon && (
            <label htmlFor={checkboxId} className="flex min-h-9 cursor-pointer items-center gap-2 ps-3 pe-2 text-sm font-medium">
              {t("map.searchAsMove")}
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
          )}
          {!hasPolygon && <span aria-hidden="true" className="h-6 w-px bg-border" />}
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
            <Button size="sm" pill variant="ghost" onClick={() => setDrawing(false)}>
              {t("map.cancelDraw")}
            </Button>
          ) : (
            <Button size="sm" pill variant="ghost" onClick={() => setDrawing(true)}>
              <PenLine aria-hidden="true" className="size-4" strokeWidth={1.75} />
              {t("map.drawArea")}
            </Button>
          )}
        </div>
      )}
      {/* Only the pill and the buttons take clicks (the caller's wrapper lets them through): clicks go through the
          hint to the map, so a corner can be placed under it while drawing. */}
      {prompts && drawing && <p className={`${panel} pointer-events-none max-w-72 px-3 py-2 text-xs text-muted`}>{t("map.drawHint")}</p>}
    </div>
  );
}

/**
 * "Search this area" (SPEC §5.2): at the map's top centre, under the toolbar, never over the lower part of the map.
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
 * Expand / collapse the map (the warm redesign, from md): expanded, the map takes the full width and grows taller and
 * the list follows below it. A browser preference (`listCollapsed` in the map UI store).
 */
export function ExpandMapToggle({ expanded, onExpanded }: { expanded: boolean; onExpanded(expanded: boolean): void }) {
  const t = useT();
  return (
    <IconButton
      label={t(expanded ? "mapTools.collapse" : "mapTools.expand")}
      aria-pressed={expanded}
      onClick={() => onExpanded(!expanded)}
      className="border border-border bg-card shadow-md max-md:hidden"
      data-expand-map
    >
      {expanded ? <Minimize2 aria-hidden="true" className="size-5" strokeWidth={1.75} /> : <Maximize2 aria-hidden="true" className="size-5" strokeWidth={1.75} />}
    </IconButton>
  );
}

/**
 * The map legend (SPEC §14.10 UI-2), collapsed to one small button; open, it names each marker by its shape and
 * glyph (the type is never told by colour alone).
 */
export function MapLegend() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const id = useId();
  const swatch = "flex size-6 shrink-0 items-center justify-center";
  return (
    <div className="pointer-events-auto flex flex-col items-start gap-2">
      {open && (
        <ul id={id} data-map-legend className={`${panel} flex flex-col gap-2 px-3 py-2.5 text-sm`}>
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
      )}
      {/* Only the button takes room from the map's fits (overlayInsets.ts); the open list is the user's choice. */}
      <Button variant="secondary" size="sm" pill aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="shadow-md" data-map-reserve="bottom">
        <Info aria-hidden="true" className="size-4" strokeWidth={1.75} />
        {t("map.legend.title")}
      </Button>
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
