import { useId, useState, type ReactNode } from "react";
import { Button, Chip, inputClasses, selectClasses, TextButton, useLocale, useT } from "~/kernel";
import { LISTING_TYPES, type ListingType } from "~/kernel/shared";
import { PROPERTY_GROUPS, typesInGroup } from "~/modules/listings/shared";
import { AMENITIES, BED_OPTIONS, BEDS_OR_MORE, countFilters, type Amenity, type SearchFilters } from "~/modules/search/schemas/mapSearch";
import type { AreaSummary } from "./types";

interface FilterPanelProps {
  filters: SearchFilters;
  areas: AreaSummary[];
  /** The selected-area filter's path (root first), shown even when it is not a governorate or city. */
  selectedPath: AreaSummary[] | null;
  onChange(filters: SearchFilters): void;
  /** Area choice: sets `area=` and fits the map (same handler as the jump dropdowns). */
  onArea(path: AreaSummary[] | null): void;
  /** "bar": compact row with a "More filters" toggle (desktop); "sheet": everything stacked (mobile). */
  layout: "bar" | "sheet";
  onDone?(): void;
}

const AGE_OPTIONS = [1, 5, 10, 20, 30];
const BATH_OPTIONS = [1, 2, 3, 4];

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

/** Filters of SPEC §5.3. Every change goes straight to the URL (and so to the search). */
export function FilterPanel({ filters, areas, selectedPath, onChange, onArea, layout, onDone }: FilterPanelProps) {
  const t = useT();
  const locale = useLocale();
  const [more, setMore] = useState(false);
  const uid = useId();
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

  const basic = (
    <>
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
      {/* Property group chips, then the group's types as a multi-select (SPEC §4.1, §5.3). */}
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
      <Group label={t("filters.price")}>
        <NumberBox name="minPrice" label={t("filters.minPrice")} value={filters.minPrice} onCommit={(minPrice) => set({ minPrice })} />
        <span className="text-muted">–</span>
        <NumberBox name="maxPrice" label={t("filters.maxPrice")} value={filters.maxPrice} onCommit={(maxPrice) => set({ maxPrice })} />
      </Group>
      <Group label={t("filters.beds")}>
        {BED_OPTIONS.map((b) => (
          <Chip key={b} selected={Boolean(filters.beds?.includes(b))} onClick={() => set({ beds: toggle(filters.beds, b) })}>
            {b === BEDS_OR_MORE ? t("filters.bedsOrMore") : b}
          </Chip>
        ))}
      </Group>
    </>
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
  const reset = active > 0 && (
    <TextButton onClick={() => onChange({})}>{t("filters.reset")}</TextButton>
  );

  if (layout === "sheet") {
    return (
      <div className="flex flex-col gap-5">
        {basic}
        {extra}
        <div className="flex items-center justify-between gap-3 pt-2">
          {reset || <span />}
          <Button onClick={onDone}>{t("filters.done")}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        {basic}
        <div className="flex items-center gap-4 pb-1">
          <TextButton tone="muted" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? t("filters.fewer") : t("filters.more")}
          </TextButton>
          {reset}
        </div>
      </div>
      {more && <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-border pt-3">{extra}</div>}
    </div>
  );
}
