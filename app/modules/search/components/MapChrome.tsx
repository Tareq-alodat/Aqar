import { ArrowLeft, Layers, Maximize2, Minimize2, PencilRuler, X } from "lucide-react";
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
export function AreaPath({ country, countryBBox, path }: { country: CountrySlug; countryBBox: BBox | null; path: AreaSummary[] }) {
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
    <nav aria-label={t("map.path")} className={`${panel} flex max-w-full items-center gap-1 overflow-x-auto px-2 py-1 md:px-3 md:py-1.5`}>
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
        <option value="">{t("map.allGovernorates")}</option>
        {[...governorates].sort(byName).map((a) => (
          <option key={a.id} value={a.id}>
            {name(a)}
          </option>
        ))}
      </select>
      {cities.length > 0 && (
        <select id={cityId} name="jumpCity" aria-label={t("map.city")} value={city?.id ?? ""} onChange={(e) => chooseCity(e.target.value)} className={select}>
          <option value="">{t("map.allCities")}</option>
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

/** Draw / clear area, "search as I move" toggle and "Search this area". */
export function MapToolbar({
  hasPolygon,
  pendingMove,
  onClearPolygon,
  onSearchThisArea,
  show = "all",
}: {
  hasPolygon: boolean;
  pendingMove: boolean;
  onClearPolygon(): void;
  onSearchThisArea(): void;
  /** "controls": the draw / search-as-I-move panel only (mobile menu); "prompts": only what must stay visible
   *  (draw hint and cancel, clear area, "Search this area") outside that menu; "all": both (md and up). */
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
        <Button size="sm" variant={hasPolygon ? "primary" : "secondary"} onClick={hasPolygon ? onClearPolygon : () => setDrawing(false)} className="shadow-lg">
          {t(hasPolygon ? "map.clearArea" : "map.cancelDraw")}
        </Button>
      )}
      {controls && (
      <div className={`${panel} flex flex-wrap items-center gap-2 px-2 py-1.5`}>
        {hasPolygon ? (
          <Button size="sm" onClick={onClearPolygon}>
            {t("map.clearArea")}
          </Button>
        ) : drawing ? (
          <Button size="sm" variant="secondary" onClick={() => setDrawing(false)}>
            {t("map.cancelDraw")}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setDrawing(true)}>
            {t("map.drawArea")}
          </Button>
        )}
        {!hasPolygon && (
          <label htmlFor={checkboxId} className="flex cursor-pointer items-center gap-2 px-1 text-sm">
            <input
              id={checkboxId}
              name="searchAsMove"
              type="checkbox"
              checked={searchAsMove}
              onChange={(e) => setSearchAsMove(e.target.checked)}
              className="accent-primary"
            />
            {t("map.searchAsMove")}
          </label>
        )}
      </div>
      )}
      {prompts && drawing && <p className={`${panel} max-w-72 px-3 py-2 text-xs text-muted`}>{t("map.drawHint")}</p>}
      {/* "Search as I move" off and the map moved: the pins and list still show the previous area until the user searches. */}
      {prompts && pendingMove && !hasPolygon && (
        <Button size="sm" onClick={onSearchThisArea} data-stale-results className="max-w-72 shadow-lg">
          {t("map.staleResults")}
        </Button>
      )}
    </div>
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
  };
  const text = notice ? messages[notice] : "";
  return (
    <div role="status" aria-live="polite" className="pointer-events-none flex justify-center">
      {text && <p className={`${panel} pointer-events-auto max-w-sm px-4 py-2 text-center text-sm`}>{text}</p>}
    </div>
  );
}

/**
 * The map's own controls at the end side (the warm redesign): expand / collapse (from md: the map takes the full
 * width and grows taller) and the layers menu (area names, prices in the pins). Each one changes the map for real.
 */
export function MapControls({
  expanded,
  onExpanded,
  showLabels,
  onShowLabels,
  showPrices,
  onShowPrices,
}: {
  expanded: boolean;
  onExpanded(expanded: boolean): void;
  showLabels: boolean;
  onShowLabels(on: boolean): void;
  showPrices: boolean;
  onShowPrices(on: boolean): void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const labelsId = useId();
  const pricesId = useId();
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
  const tool = "border border-border bg-surface text-primary-text shadow-sm hover:bg-primary-tint hover:text-primary-text";
  return (
    <div ref={ref} className="relative flex flex-col items-end gap-1.5">
      <IconButton label={t(expanded ? "mapTools.collapse" : "mapTools.expand")} aria-pressed={expanded} onClick={() => onExpanded(!expanded)} className={`${tool} max-md:hidden`}>
        {expanded ? <Minimize2 aria-hidden="true" className="size-4.5" /> : <Maximize2 aria-hidden="true" className="size-4.5" />}
      </IconButton>
      <IconButton label={t("mapTools.layers")} aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((o) => !o)} className={`${tool} ${open ? "bg-primary-tint" : ""}`}>
        <Layers aria-hidden="true" className="size-4.5" />
      </IconButton>
      {open && (
        <div id={menuId} role="group" aria-label={t("mapTools.layers")} className={`${panel} absolute end-12 top-0 z-20 flex w-max flex-col gap-1 p-2 text-sm`}>
          <label htmlFor={labelsId} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-aq-sm px-2 hover:bg-surface-sunken md:min-h-9">
            <input id={labelsId} name="layerLabels" type="checkbox" checked={showLabels} onChange={(e) => onShowLabels(e.target.checked)} className="size-4 accent-primary" />
            {t("mapTools.labels")}
          </label>
          <label htmlFor={pricesId} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-aq-sm px-2 hover:bg-surface-sunken md:min-h-9">
            <input id={pricesId} name="layerPrices" type="checkbox" checked={showPrices} onChange={(e) => onShowPrices(e.target.checked)} className="size-4 accent-primary" />
            {t("mapTools.prices")}
          </label>
        </div>
      )}
    </div>
  );
}
