import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Search } from "lucide-react";
import { useLocale, useT } from "../../i18n/useT";
import { SITE_COUNTRIES, toCountryCode } from "../../shared/countries";
import { callingCode, isPhoneCountry, phoneCountries, type PhoneCountry } from "../../shared/phone";
import { normalizeSearchText } from "../../shared/normalizeText";

interface CountryOption {
  code: PhoneCountry;
  dial: string;
  name: string;
  /** Lower-cased, normalized text the search matches: localized and English names, code, dialling code. */
  haystack: string;
}

/** The markets first (the phone country usually is one), then every other country by its localized name. */
function countryOptions(locale: string): CountryOption[] {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const english = new Intl.DisplayNames(["en"], { type: "region" });
  const markets = SITE_COUNTRIES.map((c) => toCountryCode(c) as string);
  const all = phoneCountries().map((code) => {
    const name = names.of(code) ?? code;
    const dial = callingCode(code);
    return { code, dial, name, haystack: normalizeSearchText(`${name} ${english.of(code) ?? ""} ${code} ${dial} ${dial.slice(1)}`) };
  });
  const rank = (o: CountryOption) => {
    const i = markets.indexOf(o.code);
    return i === -1 ? markets.length : i;
  };
  return all.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, locale));
}

interface PhoneCountrySelectProps {
  /** Form field name of the hidden input (default `phoneCountry`). */
  name?: string;
  value: PhoneCountry;
  onChange: (code: PhoneCountry) => void;
  /** Id of the phone input's label, so the button reads "Phone country, Phone number". */
  describedBy?: string | undefined;
}

/**
 * The "Phone country" selector (SPEC §13): a button showing the dialling code, opening a searchable list of
 * every country. The value is sent in a hidden input, so the form also works before hydration (the default,
 * the market's code). Only the code is rendered on the server: country names come from `Intl` and may differ
 * between the server and the browser.
 */
export function PhoneCountrySelect({ name = "phoneCountry", value, onChange, describedBy }: PhoneCountrySelectProps) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const options = useMemo(() => (open ? countryOptions(locale) : []), [open, locale]);
  const q = normalizeSearchText(query.trim());
  const shown = q ? options.filter((o) => o.haystack.includes(q)) : options;

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${id}-opt-${shown[active]?.code ?? ""}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, shown, id]);

  const choose = (code: PhoneCountry) => {
    onChange(code);
    setOpen(false);
    setQuery("");
    button.current?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => Math.min(Math.max(i + step, 0), Math.max(shown.length - 1, 0)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = shown[active];
      if (pick) choose(pick.code);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
  };

  return (
    <div ref={box} className="relative shrink-0">
      <input type="hidden" name={name} value={value} />
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t("phone.country")}: ${callingCode(value)} (${value})`}
        aria-describedby={describedBy}
        data-phone-country={value}
        onClick={() => {
          setActive(0);
          setOpen((o) => !o);
        }}
        className="flex h-full items-center gap-1 rounded-lg border border-muted bg-background px-2 py-2 text-foreground outline-none focus:border-primary-text focus:ring-1 focus:ring-primary-text"
      >
        <span dir="ltr" className="tabular-nums">
          {callingCode(value)}
        </span>
        <span className="text-xs text-muted">{value}</span>
        <ChevronDown aria-hidden="true" className="size-4 text-muted" />
      </button>
      {open && (
        <div className="absolute start-0 top-full z-30 mt-1 w-72 max-w-[85vw] rounded-lg border border-border bg-background shadow-lg">
          <div className="flex items-center gap-2 border-b border-border px-2">
            <Search aria-hidden="true" className="size-4 text-muted" />
            <input
              ref={search}
              type="search"
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={shown[active] ? `${id}-opt-${shown[active].code}` : undefined}
              aria-label={t("phone.search")}
              placeholder={t("phone.search")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
              className="w-full bg-transparent py-2 text-sm outline-none"
            />
          </div>
          <ul id={`${id}-list`} role="listbox" aria-label={t("phone.country")} className="max-h-64 overflow-y-auto py-1">
            {shown.map((o, i) => (
              <li
                key={o.code}
                id={`${id}-opt-${o.code}`}
                role="option"
                aria-selected={o.code === value}
                data-code={o.code}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o.code)}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-sm ${i === active ? "bg-surface" : ""} ${o.code === value ? "font-semibold" : ""}`}
              >
                <span>{o.name}</span>
                <span dir="ltr" className="tabular-nums text-muted">
                  {o.dial}
                </span>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-2 text-sm text-muted">{t("phone.noMatch")}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

interface PhoneFieldProps {
  label: string;
  /** The phone input's name (the country goes in `countryName`). */
  name: string;
  countryName?: string;
  /** The market's code: the selector's default. */
  defaultCountry: string;
  defaultValue?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean;
  autoComplete?: string;
  /** Controlled use (no form submit): the number and the country. */
  value?: string;
  onValueChange?: (v: string) => void;
  country?: string;
  onCountryChange?: (code: PhoneCountry) => void;
}

/** A phone number with its "Phone country" selector (any country; the market's by default). */
export function PhoneField({ label, name, countryName = "phoneCountry", defaultCountry, defaultValue, hint, error, required, autoComplete = "tel", value, onValueChange, country, onCountryChange }: PhoneFieldProps) {
  const id = useId();
  const initial = (isPhoneCountry(defaultCountry.toUpperCase()) ? defaultCountry.toUpperCase() : "JO") as PhoneCountry;
  const [own, setOwn] = useState<PhoneCountry>(initial);
  const current = country && isPhoneCountry(country) ? country : own;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label id={`${id}-label`} htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="flex items-stretch gap-2">
        <PhoneCountrySelect
          name={countryName}
          value={current}
          describedBy={`${id}-label`}
          onChange={(c) => {
            setOwn(c);
            onCountryChange?.(c);
          }}
        />
        <input
          id={id}
          name={name}
          type="tel"
          dir="ltr"
          inputMode="tel"
          autoComplete={autoComplete}
          maxLength={32}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...(value !== undefined ? { value, onChange: (e) => onValueChange?.(e.target.value) } : { defaultValue })}
          className={`min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 text-start text-foreground outline-none focus:border-primary-text focus:ring-1 focus:ring-primary-text ${
            error ? "border-error-text" : "border-muted"
          }`}
        />
      </div>
      {hint && (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs text-error-text">
          {error}
        </p>
      )}
    </div>
  );
}
