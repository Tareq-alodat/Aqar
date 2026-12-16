import { House, KeyRound, Repeat, SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, Chip, cx, inputClasses, Segmented, selectClasses, shortNumber, TextButton, useLocale, useT } from "~/kernel";
import { LISTING_TYPES, type ListingType } from "~/kernel/shared";
import { PROPERTY_GROUPS, typesInGroup } from "~/modules/listings/shared";
import {
  AMENITIES,
  BED_OPTIONS,
  BEDS_OR_MORE,
  countFilters,
  PRICE_CHANGE_DAYS,
  priceChangeDays,
  type Amenity,
  type SearchFilters,
} from "~/modules/search/schemas/mapSearch";
import type { AreaSummary } from "./types";

interface FilterPanelProps {
  filters: SearchFilters;
  areas: AreaSummary[];
  /** The selected-area filter's path (root first), shown even when it is not a governorate or city. */
  selectedPath: AreaSummary[] | null;
  onChange(filters: SearchFilters): void;
  /** Area choice: sets `area=` and fits the map (same handler as the jump dropdowns). */
  onArea(path: AreaSummary[] | null): void;
  /**
   * "bar": the one-row filter bar of the design (desktop, SPEC §14.10 UI-2): type, price, beds, category and
   * "More filters", each opening a small panel; "sheet": everything stacked (the mobile filters sheet).
   */
  layout: "bar" | "sheet";
  onDone?(): void;
  /** Bar only: the search box and "near me", at the bar's start. */
  search?: ReactNode;
  /** Bar only: after "More filters" (UI-2c: "Save this search", hidden until milestone 8). */
  end?: ReactNode;
}

const AGE_OPTIONS = [1, 5, 10, 20, 30];
const BATH_OPTIONS = [1, 2, 3, 4];
const TYPE_ICON: Record<ListingType, typeof House> = { sale: House, rent: KeyRound, exchange: Repeat };

/** Filters behind "More filters" (counted on its button). */
export function countExtraFilters(f: SearchFilters): number {
  return [f.baths, f.minArea ?? f.maxArea, f.amen?.length ? 1 : undefined, f.maxAge, f.pc, f.area].filter((v) => v !== undefined).length;
}

/** Number box applied on blur or Enter (no request per keystroke). */
function NumberBox({ label, name, value, onCommit }: { label: string; name: string; value: number | undefined; onCommit(v: number | undefined): void }) {
  const id = useId();
  const commit = (raw: string) => {
    const v = raw.trim() === "" ? undefined : Number(raw);
    if (v === undefined || (Number.isFinite(v) && v >= 0)) onCommit(v);
  };
  return (
    <input
      key={value ?? "empty"}
      id={id}
      name={name}
      type="number"
      inputMode="numeric"
      min={0}
      dir="ltr"
      aria-label={label}
      placeholder={label}
      defaultValue={value ?? ""}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && commit((e.target as HTMLInputElement).value)}
      className={inputClasses(false, "w-28", "sm")}
    />
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-xs font-medium text-muted">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </fieldset>
  );
}

/**
 * One chip of the bar that opens a panel below it (a disclosure: `aria-expanded`, Escape and a click outside close
 * it, Escape returns focus to the chip). The chip shows the chosen value and the check when its filter is set.
 */
export function FilterPopover({ label, value, selected, children, align = "start", wide = false }: { label: string; value?: ReactNode; selected: boolean; children: ReactNode; align?: "start" | "end"; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <Chip ref={trigger} selected={selected} value={value} expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="shrink-0">
        {label}
      </Chip>
      {open && (
        <div
          id={id}
          className={cx(
            "absolute top-full z-40 mt-2 flex max-w-[calc(100vw-2rem)] flex-col gap-4 rounded-aq-lg border border-border bg-card p-4 text-foreground shadow-lg",
            align === "start" ? "start-0" : "end-0",
            wide ? "w-[34rem]" : "w-max",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Filters of SPEC §5.3. Every change goes straight to the URL (and so to the search). */
export function FilterPanel({ filters, areas, selectedPath, onChange, onArea, layout, onDone, search, end }: FilterPanelProps) {
  const t = useT();
  const locale = useLocale();
  const [more, setMore] = useState(false);
  const uid = useId();
  const moreId = useId();
  const set = (patch: Partial<SearchFilters>) => onChange({ ...filters, ...patch });
  const toggle = <T,>(list: T[] | undefined, v: T) => {
    const next = list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v];
    return next.length ? next : undefined;
  };
  const name = (a: AreaSummary) => (locale === "ar" ? a.nameAr : a.nameEn);
  const governorates = areas.filter((a) => a.level === areas[0]?.level);
  const cities = areas.filter((a) => a.level !== governorates[0]?.level);
  const chooseArea = (id: string) => {
    const a = areas.find((x) => String(x.id) === id);
    if (!a) return onArea(null);
    const parent = areas.find((x) => x.id === a.parentId);
    onArea(parent ? [parent, a] : [a]);
  };
  // A deeper area (e.g. a neighbourhood picked in the search box) is listed too, so the select shows it.
  const selected = selectedPath?.at(-1);
  const deeperArea = selected && filters.area === selected.id && !areas.some((a) => a.id === selected.id) ? selected : undefined;

  const typeChips = (
    <Group label={t("filters.type")}>
      <Chip selected={!filters.type} onClick={() => set({ type: undefined })}>
        {t("filters.any")}
      </Chip>
      {LISTING_TYPES.map((type: ListingType) => (
        <Chip key={type} selected={filters.type === type} onClick={() => set({ type })}>
          {t(`listing.types.${type}`)}
        </Chip>
      ))}
    </Group>
  );
  // Property group chips, then the group's types as a multi-select (SPEC §4.1, §5.3).
  const category = (
    <>
      <Group label={t("filters.group")}>
        <Chip selected={!filters.g} onClick={() => set({ g: undefined, pt: undefined })}>
          {t("filters.any")}
        </Chip>
        {PROPERTY_GROUPS.map((g) => (
          <Chip key={g} selected={filters.g === g} onClick={() => set({ g, pt: undefined })}>
            {t(`propertyGroups.${g}`)}
          </Chip>
        ))}
      </Group>
      {filters.g && typesInGroup(filters.g).length > 1 && (
        <Group label={t("filters.propertyType")}>
          {typesInGroup(filters.g).map((p) => (
            <Chip key={p} selected={Boolean(filters.pt?.includes(p))} onClick={() => set({ pt: toggle(filters.pt, p) })}>
              {t(`propertyTypes.${p}`)}
            </Chip>
          ))}
        </Group>
      )}
    </>
  );
  const price = (
    <>
      <Group label={t(filters.type === "rent" ? "filters.rentPerMonth" : "filters.price")}>
        <NumberBox name="minPrice" label={t("filters.minPrice")} value={filters.minPrice} onCommit={(minPrice) => set({ minPrice })} />
        <span className="text-muted">–</span>
        <NumberBox name="maxPrice" label={t("filters.maxPrice")} value={filters.maxPrice} onCommit={(maxPrice) => set({ maxPrice })} />
      </Group>
      {/* Price per m² (SPEC §5.7): listings without an area drop out only while it is set. */}
      <Group label={t("filters.ppm2")}>
        <NumberBox name="ppm2Min" label={t("filters.ppm2Min")} value={filters.ppm2Min} onCommit={(ppm2Min) => set({ ppm2Min })} />
        <span className="text-muted">–</span>
        <NumberBox name="ppm2Max" label={t("filters.ppm2Max")} value={filters.ppm2Max} onCommit={(ppm2Max) => set({ ppm2Max })} />
      </Group>
    </>
  );
  // Price change (SPEC §5.7): asking price lowered by 2 % or more within the period.
  const priceChange = (
    <Group label={t("filters.priceChange")}>
      <Chip selected={!filters.pc} onClick={() => set({ pc: undefined, pcDays: undefined })}>
        {t("filters.any")}
      </Chip>
      {PRICE_CHANGE_DAYS.map((d) => (
        <Chip key={d} selected={filters.pc === "reduced" && priceChangeDays(filters) === d} onClick={() => set({ pc: "reduced", pcDays: d })}>
          {t("filters.reducedIn", { count: d })}
        </Chip>
      ))}
    </Group>
  );
  const beds = (
    <Group label={t("filters.beds")}>
      {BED_OPTIONS.map((b) => (
        <Chip key={b} selected={Boolean(filters.beds?.includes(b))} onClick={() => set({ beds: toggle(filters.beds, b) })}>
          {b === BEDS_OR_MORE ? t("filters.bedsOrMore") : b}
        </Chip>
      ))}
    </Group>
  );

  const extra = (
    <>
      <Group label={t("filters.baths")}>
        <select
          id={`${uid}-baths`}
          name="baths"
          aria-label={t("filters.baths")}
          value={filters.baths ?? ""}
          onChange={(e) => set({ baths: e.target.value ? Number(e.target.value) : undefined })}
          className={selectClasses()}
        >
          <option value="">{t("filters.any")}</option>
          {BATH_OPTIONS.map((b) => (
            <option key={b} value={b}>
              {t("filters.bathsMin", { count: b })}
            </option>
          ))}
        </select>
      </Group>
      <Group label={t("filters.area")}>
        <NumberBox name="minArea" label={t("filters.minArea")} value={filters.minArea} onCommit={(minArea) => set({ minArea })} />
        <span className="text-muted">–</span>
        <NumberBox name="maxArea" label={t("filters.maxArea")} value={filters.maxArea} onCommit={(maxArea) => set({ maxArea })} />
      </Group>
      <Group label={t("filters.amenities")}>
        {AMENITIES.map((a: Amenity) => (
          <Chip key={a} selected={Boolean(filters.amen?.includes(a))} onClick={() => set({ amen: toggle(filters.amen, a) })}>
            {t(`filters.amen.${a}`)}
          </Chip>
        ))}
      </Group>
      {priceChange}
      <Group label={t("filters.maxAge")}>
        <select
          id={`${uid}-maxAge`}
          name="maxAge"
          aria-label={t("filters.maxAge")}
          value={filters.maxAge ?? ""}
          onChange={(e) => set({ maxAge: e.target.value ? Number(e.target.value) : undefined })}
          className={selectClasses()}
        >
          <option value="">{t("filters.any")}</option>
          {AGE_OPTIONS.map((a) => (
            <option key={a} value={a}>
              {t("filters.maxAgeOption", { count: a })}
            </option>
          ))}
        </select>
      </Group>
      <Group label={t("filters.onlyIn")}>
        <select
          id={`${uid}-area`}
          name="area"
          aria-label={t("filters.onlyIn")}
          value={filters.area ?? ""}
          onChange={(e) => chooseArea(e.target.value)}
          className={selectClasses("max-w-56")}
        >
          <option value="">{t("filters.any")}</option>
          {deeperArea && <option value={deeperArea.id}>{name(deeperArea)}</option>}
          <optgroup label={t("map.governorate")}>
            {governorates.map((a) => (
              <option key={a.id} value={a.id}>
                {name(a)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("map.city")}>
            {cities.map((a) => (
              <option key={a.id} value={a.id}>
                {name(a)}
              </option>
            ))}
          </optgroup>
        </select>
      </Group>
    </>
  );

  const active = countFilters(filters);
  const reset = active > 0 && <TextButton onClick={() => onChange({})}>{t("filters.reset")}</TextButton>;

  if (layout === "sheet") {
    return (
      <div className="flex flex-col gap-5">
        {typeChips}
        {category}
        {price}
        {beds}
        {extra}
        <div className="flex items-center justify-between gap-3 pt-2">
          {reset || <span />}
          <Button onClick={onDone}>{t("filters.done")}</Button>
        </div>
      </div>
    );
  }

  // The one-row bar: search, near me | type (segmented) · price · beds · category … More filters.
  const priceValue =
    filters.minPrice !== undefined || filters.maxPrice !== undefined
      ? filters.maxPrice === undefined
        ? `${shortNumber(filters.minPrice!)}+`
        : `${filters.minPrice !== undefined ? shortNumber(filters.minPrice) : "0"}–${shortNumber(filters.maxPrice)}`
      : undefined;
  const ppm2Value =
    filters.ppm2Min !== undefined || filters.ppm2Max !== undefined
      ? t("filters.ppm2Value", {
          range:
            filters.ppm2Max === undefined
              ? `${shortNumber(filters.ppm2Min!)}+`
              : `${filters.ppm2Min !== undefined ? shortNumber(filters.ppm2Min) : "0"}–${shortNumber(filters.ppm2Max)}`,
        })
      : undefined;
  const priceChipValue = [priceValue, ppm2Value].filter(Boolean).join(" · ") || undefined;
  const bedsValue = filters.beds?.length ? filters.beds.map((b) => (b === BEDS_OR_MORE ? t("filters.bedsOrMore") : String(b))).join(", ") : undefined;
  const groupValue = filters.g ? t(`propertyGroups.${filters.g}`) : undefined;
  const extraCount = countExtraFilters(filters);
  return (
    <div className="flex flex-col">
      {/* One row from xl; below it (the narrow split view) the search takes its own row above the filters. */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {search && (
          <>
            <div className="flex min-w-0 basis-full items-center gap-2 xl:max-w-md xl:flex-1 xl:basis-auto 2xl:max-w-xl">{search}</div>
            <span aria-hidden="true" className="mx-1 hidden h-8 w-px shrink-0 bg-border xl:block" />
          </>
        )}
        <Segmented
          label={t("filters.type")}
          value={filters.type ?? "all"}
          onChange={(v) => set({ type: v === "all" ? undefined : v })}
          className="shrink-0"
          options={[
            { value: "all" as const, label: t("filters.allTypes") },
            ...LISTING_TYPES.map((type) => {
              const Icon = TYPE_ICON[type];
              return {
                value: type,
                label: (
                  <>
                    <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
                    <span>{t(`listing.types.${type}`)}</span>
                  </>
                ),
              };
            }),
          ]}
        />
        <FilterPopover label={t("filters.price")} value={priceChipValue} selected={priceChipValue !== undefined}>
          {price}
        </FilterPopover>
        <FilterPopover label={t("filters.beds")} value={bedsValue} selected={bedsValue !== undefined}>
          {beds}
        </FilterPopover>
        <FilterPopover label={t("filters.category")} value={groupValue} selected={groupValue !== undefined} wide>
          {category}
        </FilterPopover>
        <span className="grow" />
        <Button variant="secondary" size="sm" aria-expanded={more} aria-controls={moreId} onClick={() => setMore(!more)} className="shrink-0">
          <SlidersHorizontal aria-hidden="true" className="size-4" strokeWidth={1.75} />
          {t("filters.more")}
          {extraCount > 0 && (
            <span aria-hidden="true" className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-on-primary">
              {extraCount}
            </span>
          )}
        </Button>
        {end}
      </div>
      {more && (
        <div id={moreId} className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-border pt-3">
          {extra}
          {reset && <div className="pb-2">{reset}</div>}
        </div>
      )}
    </div>
  );
}
