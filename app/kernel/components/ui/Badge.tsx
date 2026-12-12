import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { badgeClasses, cx, STATUS_DOT, type BadgeTone, type StatusTone } from "./classes";

/** A small label with an optional icon (a type tag always has an icon and a label, §14.3). Every listing's badge looks the same. */
export function Badge({ tone = "neutral", icon: Icon, className, children }: { tone?: BadgeTone; icon?: LucideIcon; className?: string; children?: ReactNode }) {
  return (
    <span className={badgeClasses(tone, className)}>
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/** Status: a dot plus text, never colour alone. */
export function StatusDot({ tone = "neutral", className, children }: { tone?: StatusTone; className?: string; children?: ReactNode }) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-sm text-foreground", className)}>
      <span aria-hidden="true" data-dot className={cx("size-2 shrink-0 rounded-full", STATUS_DOT[tone])} />
      {children}
    </span>
  );
}
