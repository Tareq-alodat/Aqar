import { Check, ChevronDown } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { chipClasses, cx, FOCUS_RING } from "./classes";

interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "value"> {
  selected?: boolean;
  /** A chosen value ("3+ beds") shown after the label. */
  value?: ReactNode;
  /**
   * A chip that opens a panel (the map's one-row filter bar): a disclosure with `aria-expanded` and a chevron
   * instead of `aria-pressed`. `selected` still shows the check and tint when its filter is set.
   */
  expanded?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** A filter chip: selected shows a check and a tint (never colour alone), with `aria-pressed`. */
export function Chip({ selected = false, value, expanded, className, children, type = "button", ...rest }: ChipProps) {
  const disclosure = expanded !== undefined;
  return (
    <button type={type} aria-pressed={disclosure ? undefined : selected} aria-expanded={disclosure ? expanded : undefined} className={chipClasses(selected, className)} {...rest}>
      {selected && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
      <span>{children}</span>
      {value != null && <span className="font-semibold tabular-nums">{value}</span>}
      {disclosure && <ChevronDown aria-hidden="true" className={`size-4 transition-transform duration-150 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} strokeWidth={1.75} />}
    </button>
  );
}

export interface SegmentedOption<V extends string> {
  value: V;
  label: ReactNode;
}

/**
 * A segmented control: one choice of a few. The selected segment is raised (card fill and shadow), bold and
 * checked, so it is not told by colour alone.
 */
export function Segmented<V extends string>({ options, value, onChange, label, className }: { options: Array<SegmentedOption<V>>; value: V; onChange(value: V): void; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cx("inline-flex rounded-aq-md bg-surface-sunken p-1", className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cx(
              "inline-flex h-9 items-center gap-1.5 rounded-aq-sm px-4 text-sm transition-colors duration-150",
              FOCUS_RING,
              on ? "bg-card font-semibold text-foreground shadow-sm" : "font-medium text-muted hover:text-foreground",
            )}
          >
            {on && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
