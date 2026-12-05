import { BadgeAlert, AlertTriangle, Clock, MapPinOff, MessageSquareWarning, RotateCcw, Shapes, Fingerprint } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "~/kernel/i18n/useT";
import type { ListingStatus } from "~/kernel/shared/constants";

/** Shared bits of the moderation screens (SPEC §9). */

/** A short list in the page language ("a، b" / "a, b"). */
export function joinList(items: string[], locale: string): string {
  return items.join(locale === "ar" ? "، " : ", ");
}

const STATUS_TONE: Partial<Record<ListingStatus, string>> = {
  pending: "bg-accent text-on-accent",
  published: "bg-success text-on-primary",
  rejected: "bg-error text-on-primary",
  returned: "bg-primary text-on-primary",
};

export function StatusBadge({ status }: { status: ListingStatus }) {
  const t = useT();
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[status] ?? "bg-surface text-foreground"}`}>
      {t(`moderation.statuses.${status}`)}
    </span>
  );
}

export function Flag({ icon, tone = "warn", children }: { icon: "location" | "contact" | "overdue" | "resubmitted" | "license" | "type" | "identifier"; tone?: "warn" | "info"; children: ReactNode }) {
  const Icon = { location: MapPinOff, contact: MessageSquareWarning, overdue: Clock, resubmitted: RotateCcw, license: BadgeAlert, type: Shapes, identifier: Fingerprint }[icon];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${
        tone === "warn" ? "border-error/40 bg-error/10 text-error-text" : "border-border bg-background text-foreground"
      }`}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {children}
    </span>
  );
}

/** Waiting time as hours under two days, then days. */
export function Waiting({ hours }: { hours: number }) {
  const t = useT();
  return <>{hours < 48 ? t("moderation.queue.waitingHours", { count: hours }) : t("moderation.queue.waitingDays", { count: Math.floor(hours / 24) })}</>;
}

/** Text with detected contact details highlighted (SPEC §8.1); the reviewer sees the text as written. */
export function HighlightedText({ text, spans }: { text: string; spans: Array<{ start: number; end: number }> | undefined }) {
  const t = useT();
  if (!spans?.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  spans.forEach((s, i) => {
    if (s.start > at) out.push(text.slice(at, s.start));
    out.push(
      <mark key={i} title={t("moderation.review.contactHighlight")} className="rounded bg-error/20 px-0.5 text-error-text">
        {text.slice(s.start, s.end)}
      </mark>,
    );
    at = s.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

export function Warning({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-sm text-error-text">
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
