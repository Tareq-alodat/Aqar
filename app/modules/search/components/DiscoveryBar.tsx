import { SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, currencyLabel, formatNumber, IconButton, Segmented, TextButton, useLocale, useT } from "~/kernel";
import type { Locale } from "~/kernel/shared";
import { PROPERTY_GROUPS } from "~/modules/listings/shared";
import { bedsAtLeast, bedsChoice, BEDS_MIN_OPTIONS, budgetChoice, budgetKind, budgetSteps, withBudget, withTransaction, type BudgetChoice } from "~/modules/search/discoveryFilters";
import { countFilters, type NarrowingFilter, type SearchFilters } from "~/modules/search/schemas/mapSearch";
import { FilterPanel } from "./FilterPanel";
import type { AreaSummary } from "./types";

type Transaction = "all" | "sale" | "rent" | "exchange";

const compact = new Map<Locale, Intl.NumberFormat>();
/** A budget step: in full below 10,000 ("1,000"), short above ("100K", "100 ألف"); Western digits in both languages. */
function compactNumber(value: number, locale: Locale): string {
  if (value < 10_000) return formatNumber(value, locale);
  let f = compact.get(locale);
  if (!f) {
    f = new Intl.NumberFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { notation: "compact", maximumFractionDigits: 1 });
    compact.set(locale, f);
  }
  return f.format(value);
}

/** A labelled native select in the discovery bar: the label above the value, 44 px on mobile, 40 px from md. */
function BarSelect({ label, name, value, onChange, children }: { label: string; name: string; value: string; onChange(value: string): void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex h-11 shrink-0 flex-col justify-center rounded-aq-sm border border-border bg-card px-3 transition-colors duration-150 focus-within:ring-2 focus-within:ring-ring hover:border-input-border md:h-10">
      <label htmlFor={id} className="text-xs leading-none text-muted">
        {label}
      </label>
      <select
        id={id}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="-ms-1 min-w-0 cursor-pointer bg-transparent text-sm font-medium leading-tight text-foreground outline-none [&>option]:bg-card"
      >
        {children}
      </select>
    </div>
  );
}

interface DiscoveryBarProps {
  filters: SearchFilters;
  currency: string;
  onChange(filters: SearchFilters): void;
  /** Opens the full filter panel. */
  onMore(): void;
}

/**
 * The discovery bar (the warm redesign): transaction, budget, property and bedrooms as quick choices, and "More
 * filters" for the rest. Every choice is a URL filter (the same ones as the full panel), so the results, the pins and
 * the count follow at once.
 */
export function DiscoveryBar({ filters, currency, onChange, onMore }: DiscoveryBarProps) {
  const t = useT();
  const locale = useLocale();
  const kind = budgetKind(filters);
  const [a, b] = budgetSteps(currency, kind);
  const amount = (v: number) => compactNumber(v, locale);
  const budget = budgetChoice(filters, currency);
  const beds = bedsChoice(filters);
  const more = countFilters(filters);
  const { ref: rowRef, more: hidden, onScroll } = useScrollCue();

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={t("discover.filters")}
      onScroll={onScroll}
      data-more={hidden ?? undefined}
      className="aq-scroll-cue flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]"
    >
      <Segmented<Transaction>
        label={t("discover.transaction")}
        value={filters.type ?? "all"}
        onChange={(v) => onChange(withTransaction(filters, v === "all" ? undefined : v, currency))}
        className="shrink-0"
        options={[
          { value: "all", label: t("discover.all") },
          { value: "sale", label: t("discover.buy") },
          { value: "rent", label: t("discover.rent") },
          { value: "exchange", label: t("discover.exchange") },
        ]}
      />
      <BarSelect
        name="budget"
        label={t(kind === "rent" ? "discover.rentBudget" : "discover.budget", { currency: currencyLabel(currency, locale) })}
        value={budget}
        onChange={(v) => v !== "custom" && onChange(withBudget(filters, v as Exclude<BudgetChoice, "custom">, currency))}
      >
        <option value="any">{t("discover.anyAmount")}</option>
        <option value="under">{t("discover.under", { amount: amount(a) })}</option>
        <option value="between">{t("discover.between", { from: amount(a), to: amount(b) })}</option>
        <option value="over">{t("discover.over", { amount: amount(b) })}</option>
        {budget === "custom" && (
          <option value="custom" disabled>
            {t("discover.custom")}
          </option>
        )}
      </BarSelect>
      <BarSelect name="group" label={t("discover.property")} value={filters.g ?? ""} onChange={(g) => onChange({ ...filters, g: (g || undefined) as SearchFilters["g"], pt: undefined })}>
        <option value="">{t("discover.anyProperty")}</option>
        {PROPERTY_GROUPS.map((g) => (
          <option key={g} value={g}>
            {t(`propertyGroups.${g}`)}
          </option>
        ))}
      </BarSelect>
      <BarSelect
        name="bedsMin"
        label={t("discover.beds")}
        value={beds === null ? "" : String(beds)}
        onChange={(v) => v !== "custom" && onChange({ ...filters, beds: v ? bedsAtLeast(Number(v)) : undefined })}
      >
        <option value="">{t("discover.anyBeds")}</option>
        {BEDS_MIN_OPTIONS.map((n) => (
          <option key={n} value={n}>
            {t("discover.bedsMin", { count: n })}
          </option>
        ))}
        {beds === "custom" && (
          <option value="custom" disabled>
            {t("discover.custom")}
          </option>
        )}
      </BarSelect>
      <Button variant="secondary" size="sm" onClick={onMore} className="shrink-0 gap-1.5 border-border md:h-10" aria-haspopup="dialog">
        <SlidersHorizontal aria-hidden="true" className="size-4" strokeWidth={1.75} />
        {more > 0 ? t("discover.moreCount", { count: more }) : t("discover.more")}
      </Button>
    </div>
  );
}

/**
 * Which ends of a horizontally scrolling row hide more of it (the phone's discovery bar, UX review 2026-12): its far
 * edge fades out until the row is scrolled to the end. Works in both directions (`scrollLeft` is negative in RTL).
 */
function useScrollCue() {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<"start" | "end" | "both" | null>(null);
  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pos = Math.abs(el.scrollLeft);
    const start = pos > 2;
    const end = max - pos > 2;
    setMore(start && end ? "both" : start ? "start" : end ? "end" : null);
  }, []);
  useEffect(() => {
    const el = ref.current;
    onScroll();
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onScroll]);
  return { ref, more, onScroll };
}

/** The narrowing filters as removable chips, with "Reset all" (hidden when nothing narrows the results). */
export function ActiveFilters({ narrowing, onRemove, onReset }: { narrowing: NarrowingFilter[]; onRemove(key: NarrowingFilter): void; onReset(): void }) {
  const t = useT();
  if (narrowing.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="active-filters">
      <span className="sr-only">{t("discover.active")}</span>
      <ul className="flex flex-wrap items-center gap-2">
        {narrowing.map((key) => (
          <li key={key}>
            <span className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-primary-tint ps-3 pe-1 text-sm text-foreground">
              {t(`list.narrowing.${key}`)}
              <IconButton size="xs" data-filter={key} onClick={() => onRemove(key)} label={t("list.removeFilter", { filter: t(`list.narrowing.${key}`) })} className="text-primary-text">
                <X aria-hidden="true" className="size-3.5" />
              </IconButton>
            </span>
          </li>
        ))}
      </ul>
      <TextButton onClick={onReset} className="underline underline-offset-4">
        {t("discover.resetAll")}
      </TextButton>
    </div>
  );
}

/**
 * The full filter panel in a modal dialog ("More filters"): a side panel on mobile, a centred card from md. Escape,
 * the backdrop and "Show results" close it; focus returns to the button that opened it.
 */
export function MoreFiltersDialog({
  open,
  onClose,
  filters,
  areas,
  selectedPath,
  onChange,
  onArea,
}: {
  open: boolean;
  onClose(): void;
  filters: SearchFilters;
  areas: AreaSummary[];
  selectedPath: AreaSummary[] | null;
  onChange(filters: SearchFilters): void;
  onArea(path: AreaSummary[] | null): void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-auto max-h-[min(90dvh,48rem)] w-[min(94vw,40rem)] max-w-none overflow-hidden rounded-aq-lg bg-card p-0 text-foreground shadow-lg backdrop:bg-foreground/35 max-md:fixed max-md:inset-0 max-md:h-dvh max-md:max-h-none max-md:w-full max-md:rounded-none"
    >
      <div className="flex max-h-[inherit] flex-col max-md:h-full">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {t("discover.moreTitle")}
          </h2>
          <IconButton onClick={onClose} label={t("discover.close")}>
            <X aria-hidden="true" className="size-5" />
          </IconButton>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {open && <FilterPanel filters={filters} areas={areas} selectedPath={selectedPath} onChange={onChange} onArea={onArea} layout="sheet" onDone={onClose} />}
        </div>
      </div>
    </dialog>
  );
}
