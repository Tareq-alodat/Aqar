import { cx } from "./classes";

/**
 * A loading placeholder: a 1.4 s linear shimmer between `sk1` and `sk2` (`.aqar-skeleton` in app.css), off under
 * `prefers-reduced-motion`. Hidden from assistive technology; the container says it is loading (`aria-busy`).
 */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx("aqar-skeleton rounded-aq-sm", className)} />;
}
