import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { badgeClasses, cx, STATUS_DOT, STATUS_PILL, type BadgeTone, type StatusTone } from "./classes";

/** A small label with an optional icon (a type tag always has an icon and a label, §14.3). Every listing's badge looks the same. */
export function Badge({ tone = "neutral", icon: Icon, className, children }: { tone?: BadgeTone; icon?: LucideIcon; className?: string; children?: ReactNode }) {
  return (
    <span className={badgeClasses(tone, className)}>
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/**
 * Status: a dot plus text, never colour alone. `pill` (back-office lists, UI-4) puts it in a calm 24 px outline
 * pill on the surface colour: only the dot carries the tone, the text stays ink.
 */
export function StatusDot({ tone = "neutral", pill = false, className, children }: { tone?: StatusTone; pill?: boolean; className?: string; children?: ReactNode }) {
  return (
    <span className={cx(pill ? STATUS_PILL : "inline-flex items-center gap-2 text-sm text-foreground", className)}>
      <span aria-hidden="true" data-dot className={cx(pill ? "size-1.75" : "size-2", "shrink-0 rounded-full", STATUS_DOT[tone])} />
      {children}
    </span>
  );
}
