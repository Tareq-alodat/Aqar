import { BadgeAlert, Clock, Fingerprint, Flag as FlagMark, KeyRound, MapPinOff, MessageSquareWarning, RotateCcw, Shapes, TrendingDown } from "lucide-react";
import { useId, useMemo, useState, type ButtonHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { CircleAlert } from "lucide-react";
import { Button } from "~/kernel/components/ui/Button";
import { inputClasses, selectClasses } from "~/kernel/components/ui/classes";
import { TextField } from "~/kernel/components/ui/TextField";
import type { TFunction } from "~/kernel/i18n";
import { useLocale, useT } from "~/kernel/i18n/useT";
import type { PhoneField } from "~/kernel/components/ui/PhoneField";

/**
 * Translated text for a back-office error code; a code without its own text gets the generic form error. The
 * kernel asks i18n which codes have a text (`backoffice.errors.*`) instead of importing a module's code list.
 */
export function backofficeErrorText(t: TFunction, code: string | undefined): string | undefined {
  if (!code) return undefined;
  const key = `backoffice.errors.${code}`;
  const text = t(key);
  return text === key ? t("backoffice.errors.invalid_input") : text;
}

export function Card({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} id={id} className="rounded-2xl border border-border bg-card p-5">
      <h2 id={headingId} className="mb-4 text-lg font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success"; children: ReactNode }) {
  const cls =
    tone === "error"
      ? "border-error/40 bg-error/10 text-error-text"
      : tone === "success"
        ? "border-success/40 bg-success/10 text-foreground"
        : "border-border bg-background text-foreground";
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>
      {children}
    </p>
  );
}

/**
 * The back office's submit button: the `Button` primitive in the compact size (44 px on mobile, 36 px from md), `primary`
 * or `danger`. `busy` shows the spinner and disables it, keeping its width.
 */
export function PrimaryButton({ children, busy, tone = "primary", className, ...rest }: { children: ReactNode; busy?: boolean; tone?: "primary" | "danger" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Button type="submit" size="sm" variant={tone === "danger" ? "danger" : "primary"} loading={busy ?? false} className={`self-start ${className ?? ""}`} {...rest}>
      {children}
    </Button>
  );
}

export function SelectField({ label, children, ...rest }: { label: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} className={selectClasses("w-full")} {...rest}>
        {children}
      </select>
    </div>
  );
}

export function TextAreaField({ label, hint, error, ...rest }: { label: string; hint?: string; error?: string | undefined } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        rows={2}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={inputClasses(Boolean(error), "", "area")}
        {...rest}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-1.5 text-sm text-error-text">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export interface ProfileValues {
  name: string;
  email?: string;
  workPhone: string;
  phoneCountry: string;
  whatsapp: boolean;
  titleAr: string;
  titleEn: string;
}

/**
 * Supervisor profile inputs (create and edit). The email is only editable on create. The page passes the phone
 * field (`~/kernel/phone`), so the phone metadata loads only there, not with the rest of the kernel.
 */
export function SupervisorProfileFields({
  values,
  fields,
  withEmail,
  PhoneInput,
}: {
  values: ProfileValues;
  fields?: Record<string, string> | undefined;
  withEmail: boolean;
  PhoneInput: typeof PhoneField;
}) {
  const t = useT();
  const err = (k: string) => backofficeErrorText(t, fields?.[k]);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField compact label={t("backoffice.form.name")} name="name" required maxLength={80} defaultValue={values.name} error={err("name")} autoComplete="off" />
      {withEmail && (
        <TextField
          compact
          label={t("backoffice.form.email")}
          name="email"
          type="email"
          dir="ltr"
          required
          defaultValue={values.email}
          hint={t("backoffice.form.emailHint")}
          error={err("email")}
          autoComplete="off"
        />
      )}
      <PhoneInput
        label={t("backoffice.form.workPhone")}
        name="workPhone"
        defaultCountry={values.phoneCountry}
        required
        defaultValue={values.workPhone}
        hint={t("backoffice.form.workPhoneHint")}
        error={err("workPhone") ?? err("phoneCountry")}
        autoComplete="off"
      />
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="whatsapp" defaultChecked={values.whatsapp} className="size-4 accent-primary" />
        {t("backoffice.form.whatsapp")}
      </label>
      <TextField compact label={t("backoffice.form.titleAr")} name="titleAr" dir="rtl" lang="ar" maxLength={80} defaultValue={values.titleAr} hint={t("backoffice.form.optional")} error={err("titleAr")} />
      <TextField compact label={t("backoffice.form.titleEn")} name="titleEn" dir="ltr" lang="en" maxLength={80} defaultValue={values.titleEn} hint={t("backoffice.form.optional")} error={err("titleEn")} />
    </div>
  );
}

/** The one-time password, shown once after create or reset. Never stored client-side beyond this render. */
export function OneTimePassword({ heading, password, children }: { heading: string; password: string; children?: ReactNode }) {
  const t = useT();
  return (
    <div role="status" className="flex flex-col gap-3 rounded-2xl border border-success/40 bg-success/10 p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <KeyRound aria-hidden="true" className="size-5" />
        {heading}
      </h2>
      <div>
        <p className="text-sm font-medium">{t("backoffice.created.otpLabel")}</p>
        <p dir="ltr" className="mt-1 select-all rounded-lg border border-border bg-background px-3 py-2 text-start font-mono text-lg tracking-wide">
          {password}
        </p>
      </div>
      <p className="text-sm">{t("backoffice.created.otpNote")}</p>
      {children}
    </div>
  );
}

export interface TreeArea {
  id: number;
  parentId: number | null;
  level: string;
  nameAr: string;
  nameEn: string;
}

/**
 * Scope picker: the country's area tree with checkboxes (`name="areaId"`).
 * Works without JavaScript; the selected count updates with it.
 */
export function ScopePicker({ countries, selected }: { countries: Array<{ code: string; areas: TreeArea[] }>; selected: number[] }) {
  const t = useT();
  const locale = useLocale();
  const [checked, setChecked] = useState(() => new Set(selected));
  const byParent = useMemo(() => {
    const m = new Map<number | null, TreeArea[]>();
    for (const c of countries) for (const a of c.areas) m.set(a.parentId, [...(m.get(a.parentId) ?? []), a]);
    const name = (a: TreeArea) => (locale === "ar" ? a.nameAr : a.nameEn);
    for (const list of m.values()) list.sort((a, b) => name(a).localeCompare(name(b), locale));
    return m;
  }, [countries, locale]);
  // Groups with saved selections inside start open (initial state only, so user toggles are kept).
  const initial = useMemo(() => new Set(selected), [selected]);
  const hasCheckedBelow = (id: number): boolean => (byParent.get(id) ?? []).some((c) => initial.has(c.id) || hasCheckedBelow(c.id));

  const toggle = (id: number, on: boolean) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const renderNode = (a: TreeArea, depth: number): ReactNode => {
    const children = byParent.get(a.id) ?? [];
    const box = (
      <label className="flex items-center gap-2 py-1 text-sm">
        <input
          type="checkbox"
          name="areaId"
          value={a.id}
          defaultChecked={selected.includes(a.id)}
          onChange={(e) => toggle(a.id, e.currentTarget.checked)}
          className="size-4 accent-primary"
        />
        <span>{locale === "ar" ? a.nameAr : a.nameEn}</span>
        <span className="text-xs text-muted">{t(`backoffice.scopes.levels.${a.level}`)}</span>
      </label>
    );
    if (!children.length) return <li key={a.id}>{box}</li>;
    return (
      <li key={a.id}>
        {box}
        <details open={depth === 0 && hasCheckedBelow(a.id)} className="ms-6">
          <summary className="cursor-pointer py-0.5 text-xs text-muted">{t("backoffice.scopes.inside", { count: children.length })}</summary>
          <ul className="border-s border-border ps-3">{children.map((c) => renderNode(c, depth + 1))}</ul>
        </details>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium" aria-live="polite">
        {t("backoffice.scopes.selected", { count: checked.size })}
      </p>
      {countries.map((c) => {
        const roots = c.areas.filter((a) => a.parentId === null || !c.areas.some((p) => p.id === a.parentId));
        return (
          <fieldset key={c.code} className="rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-semibold">{t(`countries.${c.code.toLowerCase()}`)}</legend>
            <ul className="max-h-96 overflow-y-auto">{roots.map((a) => renderNode(a, 0))}</ul>
          </fieldset>
        );
      })}
    </div>
  );
}

export type FlagIcon = "location" | "contact" | "overdue" | "resubmitted" | "license" | "type" | "identifier" | "price" | "flag";

/**
 * A queue flag (back-office lists; SPEC §9). `iconOnly` (the queue tables of UI-4, after the row's first flag)
 * shows only the icon in a 24 px chip; the text stays as its tooltip and for screen readers.
 */
export function Flag({ icon, tone = "warn", iconOnly = false, truncate = false, children }: { icon: FlagIcon; tone?: "warn" | "info"; iconOnly?: boolean; truncate?: boolean; children: ReactNode }) {
  const Icon = { location: MapPinOff, contact: MessageSquareWarning, overdue: Clock, resubmitted: RotateCcw, license: BadgeAlert, type: Shapes, identifier: Fingerprint, price: TrendingDown, flag: FlagMark }[icon];
  const toneClasses = tone === "warn" ? "border-error/40 bg-error/10 text-error-text" : "border-border bg-background text-foreground";
  if (iconOnly) {
    return (
      <span title={typeof children === "string" ? children : undefined} className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full border ${toneClasses}`}>
        <Icon aria-hidden="true" className="size-3.5" />
        <span className="sr-only">{children}</span>
      </span>
    );
  }
  return (
    <span
      title={truncate && typeof children === "string" ? children : undefined}
      className={`inline-flex min-w-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${toneClasses}`}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {truncate ? <span className="max-w-32 truncate">{children}</span> : children}
    </span>
  );
}

/** Waiting time as hours under two days, then days. `short` (the queue table's "Waiting" column) drops the word "waiting". */
export function Waiting({ hours, short = false }: { hours: number; short?: boolean }) {
  const t = useT();
  const suffix = short ? "Short" : "";
  return <>{hours < 48 ? t(`moderation.queue.waitingHours${suffix}`, { count: hours }) : t(`moderation.queue.waitingDays${suffix}`, { count: Math.floor(hours / 24) })}</>;
}

/** An on/off status pill (active country, active account, active number). */
export function StatusPill({ on, children }: { on: boolean; children: ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${on ? "bg-success/15 text-foreground" : "bg-muted/20 text-muted"}`}>{children}</span>;
}

/** Date and time in the page's language, Jordan time (back-office lists and histories). */
export function DateTime({ iso }: { iso: string }) {
  const locale = useLocale();
  const text = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Amman" }).format(new Date(iso));
  return <time dateTime={iso}>{text}</time>;
}
