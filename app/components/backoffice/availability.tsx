import { Form } from "react-router";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { backofficeErrorText, Card, Notice, PrimaryButton, SelectField } from "../../kernel/components/backoffice/parts";

/** Supervisor availability (SPEC §4.2 B): status badge, leave list and the record-leave form. */

export interface AvailabilityStatus {
  state: "available" | "on_leave" | "at_capacity" | "inactive";
  leaveUntil: string | null;
  openListings: number;
  maxOpenListings: number;
  overdue: number;
}

export interface LeaveRow {
  id: number;
  startsOn: string;
  endsOn: string;
  backup: { id: number; name: string };
  createdBy: string | null;
  started: boolean;
  cancelled: boolean;
}

const TONE: Record<AvailabilityStatus["state"], string> = {
  available: "bg-success/15 text-foreground",
  on_leave: "bg-accent text-on-accent",
  at_capacity: "bg-error/15 text-error-text",
  inactive: "bg-muted/20 text-muted",
};

/** A date (YYYY-MM-DD) as the reader expects it, Western digits. */
export function formatDay(day: string, locale: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium", timeZone: "UTC" });
}

export function AvailabilityBadge({ status }: { status: AvailabilityStatus }) {
  const t = useT();
  const locale = useLocale();
  const label =
    status.state === "on_leave" && status.leaveUntil
      ? t("availability.state.on_leave_until", { date: formatDay(status.leaveUntil, locale) })
      : t(`availability.state.${status.state}`);
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[status.state]}`}>{label}</span>;
}

/** Open (of the cap) and overdue counts. */
export function WorkloadText({ status }: { status: AvailabilityStatus }) {
  const t = useT();
  return (
    <span className="text-sm">
      {t("availability.open", { open: status.openListings.toLocaleString("en"), max: status.maxOpenListings.toLocaleString("en") })}
      {status.overdue > 0 && <span className="ms-2 font-semibold text-error-text">{t("availability.overdue", { count: status.overdue })}</span>}
    </span>
  );
}

export interface LeaveResult {
  intent: "leave" | "cancelLeave";
  ok: boolean;
  moved?: number;
  error?: string;
  fields?: Record<string, string>;
}

/** The supervisor's leave: list (with cancel) and a form to record new leave with a backup. */
export function LeavePanel({
  leaves,
  backups,
  today,
  result,
  busy,
}: {
  leaves: LeaveRow[];
  backups: Array<{ id: number; name: string }>;
  today: string;
  result: LeaveResult | undefined;
  busy: unknown;
}) {
  const t = useT();
  const locale = useLocale();
  const leave = result?.intent === "leave" ? result : undefined;
  const cancel = result?.intent === "cancelLeave" ? result : undefined;
  const current = leaves.filter((l) => !l.cancelled && l.endsOn >= today);
  const fieldError = (k: string) => backofficeErrorText(t, leave?.fields?.[k]);

  return (
    <Card title={t("availability.leave.heading")}>
      <p className="mb-4 text-sm text-muted">{t("availability.leave.intro")}</p>
      {leave?.ok && <Notice tone="success">{t("availability.leave.recorded", { count: leave.moved ?? 0 })}</Notice>}
      {leave && !leave.ok && leave.error && <Notice tone="error">{backofficeErrorText(t, leave.error)}</Notice>}
      {cancel?.ok && <Notice tone="success">{t("availability.leave.cancelled")}</Notice>}
      {cancel && !cancel.ok && <Notice tone="error">{backofficeErrorText(t, cancel.error ?? "invalid_input")}</Notice>}

      {current.length > 0 ? (
        <ul className="my-4 flex flex-col gap-2">
          {current.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span>
                {t("availability.leave.row", { from: formatDay(l.startsOn, locale), to: formatDay(l.endsOn, locale), backup: l.backup.name })}
                {l.started && <span className="ms-2 text-xs text-muted">{t("availability.leave.started")}</span>}
              </span>
              <Form method="post">
                <input type="hidden" name="intent" value="cancelLeave" />
                <input type="hidden" name="leaveId" value={l.id} />
                <button type="submit" disabled={busy === "cancelLeave"} className="rounded-lg px-2 py-1 text-sm font-medium text-error-text hover:bg-surface">
                  {t("availability.leave.cancel")}
                </button>
              </Form>
            </li>
          ))}
        </ul>
      ) : (
        <p className="my-4 text-sm text-muted">{t("availability.leave.none")}</p>
      )}

      {backups.length === 0 ? (
        <Notice>{t("availability.leave.noBackup")}</Notice>
      ) : (
        <Form method="post" className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="leave" />
          <div className="grid gap-3 sm:grid-cols-2">
            <DateField name="startsOn" label={t("availability.leave.startsOn")} min={today} error={fieldError("startsOn")} />
            <DateField name="endsOn" label={t("availability.leave.endsOn")} min={today} error={fieldError("endsOn")} />
          </div>
          <SelectField label={t("availability.leave.backup")} name="backupId" defaultValue="">
            <option value="" disabled>
              {t("availability.leave.chooseBackup")}
            </option>
            {backups.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </SelectField>
          {fieldError("backupId") && <p className="text-sm text-error-text">{fieldError("backupId")}</p>}
          <p className="text-xs text-muted">{t("availability.leave.note")}</p>
          <PrimaryButton busy={busy === "leave"}>{t("availability.leave.record")}</PrimaryButton>
        </Form>
      )}
    </Card>
  );
}

function DateField({ name, label, min, error }: { name: string; label: string; min: string; error: string | undefined }) {
  const id = `leave-${name}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type="date"
        required
        min={min}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="rounded-lg border border-muted bg-background px-3 py-2 text-foreground"
      />
      {error && (
        <p id={`${id}-error`} className="text-sm text-error-text">
          {error}
        </p>
      )}
    </div>
  );
}

/** Today in Jordan (YYYY-MM-DD): leave dates are Jordan days (SPEC §4.2 B1). */
export function todayInJordan(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
