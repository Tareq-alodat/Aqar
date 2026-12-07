import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "~/kernel";
import type { ListingStatus } from "~/kernel/shared";

/** Shared bits of the moderation screens (SPEC §9). */

/** A short list in the page language ("a، b" / "a, b"). */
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

// `Flag` and `Waiting` are the kernel's back-office UI kit (used by the agents queue too); re-exported for this module.
export { Flag, Waiting } from "~/kernel";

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
