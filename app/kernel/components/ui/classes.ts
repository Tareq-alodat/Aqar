/**
 * Class helpers of the UI-1 primitives (SPEC §14.2, §14.3, §14.11). Only theme tokens (`--aqar-*` through the
 * Tailwind theme) and logical utilities: no hex values, no left/right, no ad-hoc pixel spacing.
 */
export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(" ");

/** The focus ring every interactive primitive shows (WCAG 1.4.11: `ring` reaches 3:1). */
export const FOCUS_RING = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "accent";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Heights 36 / 44 / 52 px; on mobile never below 44 (so `sm` is 44 until `md`). Radius 12. One primary button per
 * view. `accent` (amber) is only for "أضف إعلانك / Add listing" (SPEC §14.3).
 */
export const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: "h-11 px-4 text-sm md:h-9",
  md: "h-11 px-5 text-base",
  lg: "h-13 px-6 text-base",
};

export const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover",
  secondary: "border border-input-border bg-card text-foreground hover:bg-surface",
  ghost: "text-primary-text hover:bg-primary-tint",
  danger: "bg-error text-on-primary hover:opacity-90",
  accent: "bg-accent text-on-accent hover:bg-accent-hover",
};

export function buttonClasses({ variant = "primary", size = "md", block = false, className }: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; className?: string } = {}): string {
  return cx(
    "relative inline-flex select-none items-center justify-center gap-2 rounded-aq-md font-semibold transition-colors duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-60",
    FOCUS_RING,
    BUTTON_SIZE[size],
    BUTTON_VARIANT[variant],
    block && "w-full",
    className,
  );
}

/** Chip (36 px, pill): selected = check + tint, never colour alone; the border is decorative (§14.3). */
export function chipClasses(selected: boolean, className?: string): string {
  return cx(
    "inline-flex h-9 select-none items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors duration-150",
    FOCUS_RING,
    selected ? "border-primary bg-primary-tint text-primary-text" : "border-border bg-card text-foreground hover:bg-surface",
    className,
  );
}

export type BadgeTone = "neutral" | "primary" | "rent" | "success" | "warning";
/** Tints from the theme; text on each tint is checked by `theme.contrast.test.ts`. */
export const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: "bg-surface text-foreground",
  primary: "bg-primary-tint text-primary-text",
  rent: "bg-secondary-tint text-secondary",
  success: "bg-success-tint text-success",
  warning: "bg-accent-tint text-warning",
};

export function badgeClasses(tone: BadgeTone = "neutral", className?: string): string {
  return cx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", BADGE_TONE[tone], className);
}

export type StatusTone = "neutral" | "success" | "warning" | "error" | "primary";
export const STATUS_DOT: Record<StatusTone, string> = {
  neutral: "bg-muted",
  success: "bg-success",
  warning: "bg-warning",
  error: "bg-error",
  primary: "bg-primary",
};

/** Text input (46 px, radius 12, 1.5 px `input-border`; `ring` border and a 3 px halo at 28 % on focus). */
export function inputClasses(invalid: boolean, className?: string): string {
  return cx(
    "h-11.5 w-full rounded-aq-md border-[1.5px] bg-card px-3 text-base text-foreground outline-none transition-colors duration-150 placeholder:text-muted",
    "focus:border-ring focus:ring-[3px] focus:ring-ring/28 disabled:opacity-60",
    invalid ? "border-error" : "border-input-border",
    className,
  );
}

/**
 * The property card (SPEC §14.3, §14.9): horizontal, one size for every listing. 150 px image + 10 px padding =
 * a fixed 170 px card, radius 16. Hover: `input-border` + `shadow-md`; selected: a 1 px `primary` border. No
 * ribbon, no glow, no scale-up, no size variant of any kind (SPEC §14.4): the building card, the skeleton and the
 * mobile mini card use exactly these classes.
 */
export const CARD_HEIGHT = "h-42.5";
export const CARD_IMAGE = "relative size-37.5 shrink-0 overflow-hidden rounded-aq-md";
export const CARD_BODY = "flex min-w-0 flex-1 flex-col gap-1";
export const CARD_PRICE = "text-price font-bold text-foreground tabular-nums";
export const CARD_TITLE = "truncate text-start text-sm font-semibold";
export const CARD_META = "truncate text-xs text-muted";
export const CARD_FACTS = "flex items-center gap-x-3 overflow-hidden text-xs text-muted";
export const CARD_FOOTER = "mt-auto flex items-center gap-2";

export function propertyCardClasses(active: boolean, className?: string): string {
  return cx(
    "group relative flex w-full gap-3 overflow-hidden rounded-aq-lg border bg-card p-2.5 shadow-card transition-[border-color,box-shadow] duration-150",
    CARD_HEIGHT,
    "hover:shadow-md",
    active ? "border-primary" : "border-border hover:border-input-border focus-within:border-input-border",
    className,
  );
}
