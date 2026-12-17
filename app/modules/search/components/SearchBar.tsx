import { LoaderCircle, LocateFixed, MapPin, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Button, IconButton, inputClasses, useLocale, useT } from "~/kernel";
import { cleanQuery, Q_MAX_LENGTH, RADII_KM, roundNear, type LngLat, type RadiusKm } from "~/modules/search/schemas/mapSearch";
import { useMapUi } from "~/modules/search/mapUiStore";
import { classifySearchText } from "~/modules/search/areaJump";
import { fetchSuggestions } from "./api";
import type { AreaSuggestion } from "./types";

/**
 * Search bar of the map page (SPEC §5.6): one bilingual free-text box with
 * location autocomplete, and "near me".
 */

const SUGGEST_DEBOUNCE_MS = 250;
const SUGGEST_MIN_CHARS = 2;

/** "عبدون، عمان": the area and its ancestors, without repeating a name (Amman city in Amman governorate). */
export function suggestionPath(s: AreaSuggestion, locale: "ar" | "en", separator: string): string {
  const names = [s, ...s.parents].map((a) => (locale === "ar" ? a.nameAr : a.nameEn));
  return names.filter((n, i) => i === 0 || n !== names[i - 1]).join(separator);
}

interface SearchBoxProps {
  country: string;
  q: string | undefined;
  onSearch(q: string | undefined): void;
  onLocation(area: AreaSuggestion): void;
}

type Option = { kind: "text"; q: string } | { kind: "area"; area: AreaSuggestion };

/** Free-text box (ARIA combobox): Enter searches listings; choosing an area flies the map there instead. */
export function SearchBox({ country, q, onSearch, onLocation }: SearchBoxProps) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState(q ?? "");
  const [focused, setFocused] = useState(false);
  /** Suggestions and the query they answer (older answers are not shown). */
  const [fetched, setFetched] = useState<{ q: string; items: AreaSuggestion[] }>({ q: "", items: [] });
  const [active, setActive] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // The URL changed (Back, a shared link, "clear"): show its query.
  const [shownQ, setShownQ] = useState(q);
  if (q !== shownQ) {
    setShownQ(q);
    setText(q ?? "");
  }

  const cleaned = cleanQuery(text);
  const wantSuggestions = focused && cleaned !== undefined && cleaned.length >= SUGGEST_MIN_CHARS;
  const suggestions = wantSuggestions && fetched.q === cleaned ? fetched.items : [];
  useEffect(() => {
    if (!wantSuggestions || !cleaned) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchSuggestions(country, cleaned, controller.signal)
        .then((r) => setFetched({ q: cleaned, items: r.items }))
        // Suggestions are optional: on any error (incl. 429) just show none.
        .catch((error) => {
          if ((error as Error).name !== "AbortError") setFetched({ q: cleaned, items: [] });
        });
    }, SUGGEST_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [country, cleaned, wantSuggestions]);

  const options: Option[] = [...(cleaned ? [{ kind: "text" as const, q: cleaned }] : []), ...suggestions.map((area) => ({ kind: "area" as const, area }))];
  const open = focused && !dismissed && cleaned !== undefined && options.length > 0;

  const choose = (o: Option) => {
    setDismissed(true);
    setActive(-1);
    if (o.kind === "text") {
      onSearch(o.q);
    } else {
      // A place, not a text filter: fly there and keep the current query in the box.
      setText(q ?? "");
      onLocation(o.area);
    }
    inputRef.current?.blur();
  };

  /**
   * Enter in the box (SPEC §5.6): text that is exactly an area's name is a jump to that area, anything else a
   * keyword. The suggestions for this very text decide it (fetched now when they have not arrived yet); if they
   * cannot be had, it is a keyword. The explicit «بحث عن "كلمة"» option is always a keyword.
   */
  const submit = async () => {
    setDismissed(true);
    inputRef.current?.blur();
    if (!cleaned) return onSearch(undefined);
    let items = fetched.q === cleaned ? fetched.items : null;
    if (items === null && cleaned.length >= SUGGEST_MIN_CHARS) {
      try {
        items = (await fetchSuggestions(country, cleaned, new AbortController().signal)).items;
      } catch {
        items = null;
      }
    }
    const kind = classifySearchText(cleaned, items ?? []);
    if (kind.kind === "area") {
      setText(q ?? "");
      onLocation(kind.area);
    } else onSearch(kind.q);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setDismissed(false);
      if (options.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && active >= 0 && options[active]) choose(options[active]);
      else void submit();
    } else if (e.key === "Escape") {
      if (open) setDismissed(true);
      else setText("");
    }
  };

  const clear = () => {
    setText("");
    if (q) onSearch(undefined);
    inputRef.current?.focus();
  };

  const optionId = (i: number) => `${id}-opt-${i}`;
  const separator = t("search.pathSeparator");

  return (
    <div role="search" className="relative min-w-0 flex-1">
      <label htmlFor={`${id}-input`} className="sr-only">
        {t("search.label")}
      </label>
      <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <input
        ref={inputRef}
        id={`${id}-input`}
        name="q"
        type="search"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        enterKeyHint="search"
        maxLength={Q_MAX_LENGTH}
        value={text}
        placeholder={t("search.placeholder")}
        onChange={(e) => {
          setText(e.target.value);
          setActive(-1);
          setDismissed(false);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        className={inputClasses(false, "ps-9 pe-9 [&::-webkit-search-cancel-button]:hidden", "pill")}
      />
      {text && (
        <IconButton size="xs" onClick={clear} label={t("search.clear")} className="absolute end-2 top-1/2 -translate-y-1/2">
          <X aria-hidden="true" className="size-4" />
        </IconButton>
      )}

      <ul
        id={listId}
        role="listbox"
        aria-label={t("search.label")}
        hidden={!open}
        className="absolute inset-x-0 top-full z-40 mt-1 max-h-80 overflow-y-auto rounded-xl border border-border bg-card py-1 shadow-lg"
      >
        {options.map((o, i) => (
          <li
            key={o.kind === "text" ? "text" : o.area.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            // Keep the focus in the input until the click lands.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(o)}
            onMouseEnter={() => setActive(i)}
            className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-sm ${i === active ? "bg-surface" : ""}`}
          >
            {o.kind === "text" ? (
              <>
                <Search aria-hidden="true" className="size-4 shrink-0 text-muted" />
                <span className="truncate">{t("search.forText", { q: o.q })}</span>
              </>
            ) : (
              <>
                <MapPin aria-hidden="true" className="size-4 shrink-0 text-primary-text" />
                <span className="truncate">{suggestionPath(o.area, locale, separator)}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface NearMeProps {
  near: LngLat | undefined;
  radius: RadiusKm;
  /** May look up where the location is first; the button shows "locating" until it settles. */
  onNear(near: LngLat | undefined): void | Promise<void>;
  onRadius(radius: RadiusKm): void;
  /** In the map's control rail (SPEC §14.12): an icon button; on, it is pressed (a press turns it off) and the radius
   *  and clear sit in a small pill beside it. */
  rail?: boolean;
}

/**
 * "Near me": asks for the browser's location only when pressed (never on page
 * load), rounded to 3 decimals before it leaves this component (SPEC §5.6).
 */
export function NearMe({ near, radius, onNear, onRadius, rail = false }: NearMeProps) {
  const radiusId = useId();
  const t = useT();
  const locale = useLocale();
  const setNotice = useMapUi((s) => s.setNotice);
  const [locating, setLocating] = useState(false);

  const locate = () => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setNotice("geo_unavailable");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void Promise.resolve(onNear(roundNear({ lng: pos.coords.longitude, lat: pos.coords.latitude })))
          .catch(() => setNotice("geo_unavailable"))
          .finally(() => setLocating(false));
      },
      (error) => {
        setLocating(false);
        setNotice(error.code === error.PERMISSION_DENIED ? "geo_denied" : "geo_unavailable");
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
    );
  };

  if (rail) {
    const icon = locating ? <LoaderCircle aria-hidden="true" className="size-5 animate-spin" /> : <LocateFixed aria-hidden="true" className="size-5" strokeWidth={1.75} />;
    return (
      <div className="relative" data-near-me>
        <IconButton
          size="rail"
          tone={near ? "onPrimary" : "onMap"}
          label={t("search.nearMe")}
          aria-pressed={Boolean(near)}
          aria-busy={locating || undefined}
          disabled={locating}
          onClick={near ? () => onNear(undefined) : locate}
          className={near ? "bg-primary shadow-md" : undefined}
        >
          {icon}
          <span className="sr-only">{t("search.nearMe")}</span>
        </IconButton>
        {near && (
          <div
            dir={locale === "ar" ? "rtl" : "ltr"}
            role="group"
            aria-label={t("search.nearActive", { km: radius })}
            className="absolute start-full top-0 ms-2 flex h-11 items-center gap-1 rounded-full bg-primary ps-3 pe-1 text-sm whitespace-nowrap text-on-primary shadow-md min-[681px]:h-10"
          >
            <label htmlFor={radiusId} className="flex items-center">
              <span className="sr-only">{t("search.radius")}</span>
              <select
                id={radiusId}
                name="radius"
                value={radius}
                onChange={(e) => onRadius(Number(e.target.value) as RadiusKm)}
                className="cursor-pointer rounded-md bg-transparent px-1 py-1 font-semibold text-on-primary focus-visible:outline-2 focus-visible:outline-on-primary [&>option]:bg-card [&>option]:text-foreground"
              >
                {RADII_KM.map((r) => (
                  <option key={r} value={r}>
                    {t("search.radiusKm", { km: r })}
                  </option>
                ))}
              </select>
            </label>
            <IconButton tone="onPrimary" onClick={() => onNear(undefined)} label={t("search.clearNear")}>
              <X aria-hidden="true" className="size-4" />
            </IconButton>
          </div>
        )}
      </div>
    );
  }

  if (!near) {
    return (
      <Button variant="secondary" size="sm" pill onClick={locate} disabled={locating} aria-busy={locating || undefined} className="shrink-0 max-sm:px-0 max-sm:aspect-square">
        {locating ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <LocateFixed aria-hidden="true" className="size-4" />}
        <span className={locating ? "" : "max-sm:sr-only"}>{locating ? t("search.locating") : t("search.nearMe")}</span>
      </Button>
    );
  }

  return (
    <div role="group" aria-label={t("search.nearActive", { km: radius })} className="flex h-11 shrink-0 items-center gap-1 rounded-full bg-primary ps-3 pe-1 md:h-10 text-sm text-on-primary">
      <LocateFixed aria-hidden="true" className="size-4" />
      <label htmlFor={radiusId} className="flex items-center">
        <span className="sr-only">{t("search.radius")}</span>
        <select
          id={radiusId}
          name="radius"
          value={radius}
          onChange={(e) => onRadius(Number(e.target.value) as RadiusKm)}
          className="cursor-pointer rounded-md bg-transparent px-1 py-1 font-semibold text-on-primary focus-visible:outline-2 focus-visible:outline-on-primary [&>option]:bg-card [&>option]:text-foreground"
        >
          {RADII_KM.map((r) => (
            <option key={r} value={r}>
              {t("search.radiusKm", { km: r })}
            </option>
          ))}
        </select>
      </label>
      <IconButton tone="onPrimary" onClick={() => onNear(undefined)} label={t("search.clearNear")}>
        <X aria-hidden="true" className="size-4" />
      </IconButton>
    </div>
  );
}
