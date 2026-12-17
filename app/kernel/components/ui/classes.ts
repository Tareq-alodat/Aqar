/**
 * Class helpers of the UI-1 primitives (SPEC §14.2, §14.3, §14.11). Only theme tokens (`--aqar-*` through the
 * Tailwind theme) and logical utilities: no hex values, no left/right, no ad-hoc pixel spacing.
 */
import type { ListingStatus } from "~/kernel/shared/constants";

export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(" ");

/** The focus ring every interactive primitive shows (WCAG 1.4.11: `ring` reaches 3:1). */
export const FOCUS_RING = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** The same ring on the navy header, where `ring` (petrol) would not reach 3:1: white, like every control there. */
export const FOCUS_RING_ON_HEADER = "outline-none focus-visible:ring-2 focus-visible:ring-on-header";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "accent" | "success";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Heights 36 / 44 / 52 px; on mobile never below 44 (so `sm` is 44 until `md`). Radius 12. One primary button per
 * view (the header's "List your property" is a primary button). `accent` (amber) is no longer used on pages since the warm
 * direction (SPEC §14.3); it stays on the kit page only.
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
  // WhatsApp on the listing page: the `success` token, never for anything else.
  success: "bg-success text-on-primary hover:opacity-90",
};

export function buttonClasses({ variant = "primary", size = "md", block = false, pill = false, className }: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; pill?: boolean; className?: string } = {}): string {
  return cx(
    "relative inline-flex select-none items-center justify-center gap-2 font-semibold transition-colors duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-60",
    FOCUS_RING,
    pill ? "rounded-full" : "rounded-aq-md",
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
/** The calm status pill (§14.10 UI-4): outline on the surface colour, ink text; the dot alone carries the tone. */
/** Listing status → its dot tone in the back office (UI-4): calm, and only the dot is coloured. */
export const LISTING_STATUS_TONE: Record<ListingStatus, StatusTone> = {
  draft: "neutral",
  pending: "warning",
  published: "success",
  rejected: "error",
  returned: "primary",
  reserved: "neutral",
  sold: "neutral",
  rented: "neutral",
  archived: "neutral",
};
export const STATUS_PILL =
  "inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface px-2.5 text-xs font-semibold text-foreground";

export type InputSize = "md" | "sm" | "pill" | "area";
const INPUT_SIZE: Record<InputSize, string> = {
  md: "h-11.5 w-full rounded-aq-md px-3 text-base",
  // Filters and dense forms: 44 px on mobile, 36 px from md; the caller sets the width.
  sm: "h-11 rounded-aq-md px-2.5 text-sm md:h-9",
  // The search box: a pill, 44 px on mobile, 40 px from md.
  pill: "h-11 w-full rounded-full px-3 text-sm md:h-10",
  // A textarea: the same border and radius, as tall as its rows.
  area: "min-h-24 w-full rounded-aq-md px-3 py-2 text-base",
};

/** Text input (46 px, radius 12, 1.5 px `input-border`; `ring` border and a 3 px halo at 28 % on focus). `sm` and `pill` are the compact sizes. */
export function inputClasses(invalid: boolean, className?: string, size: InputSize = "md"): string {
  return cx(
    "border-[1.5px] bg-card text-foreground outline-none transition-colors duration-150 placeholder:text-muted",
    INPUT_SIZE[size],
    "focus:border-ring focus:ring-[3px] focus:ring-ring/28 disabled:opacity-60",
    invalid ? "border-error" : "border-input-border",
    className,
  );
}

/** A native select in the compact size (same border, radius and focus as the text input). */
export const selectClasses = (className?: string): string => inputClasses(false, cx("cursor-pointer", className), "sm");

/** Icon-only button: 44 px on mobile, 36 px from md (`xs`: 24 px, only inside a chip or a pill that already has its own target). */
/** `rail`: the map's control rail (SPEC §14.12): 44 px up to 680 px wide, 40 px above. */
export const ICON_BUTTON_SIZE = { md: "size-11 md:size-9", xs: "size-6", rail: "size-11 min-[681px]:size-10" } as const;
export type IconButtonTone = "default" | "onPrimary" | "onImage" | "onHeader" | "onMap";
const ICON_BUTTON_TONE: Record<IconButtonTone, string> = {
  default: "text-muted hover:bg-surface hover:text-foreground disabled:opacity-40",
  onPrimary: "text-on-primary hover:bg-primary-hover disabled:opacity-40",
  // Over a photo (gallery arrows): a dark scrim and white, the same for every photo.
  onImage: "bg-black/45 text-white hover:bg-black/65 disabled:opacity-0",
  // On the navy header bar (the phone header's bell and menu): white, a light tint on hover and a white ring.
  onHeader: "text-on-header hover:bg-on-header/10 disabled:opacity-40",
  // Over the map (its control rail): a card with a hairline and a shadow, so it reads on any basemap.
  onMap: "border border-border bg-card text-foreground shadow-md hover:bg-surface disabled:opacity-40",
};
export function iconButtonClasses({ size = "md", tone = "default", className }: { size?: keyof typeof ICON_BUTTON_SIZE; tone?: IconButtonTone; className?: string } = {}): string {
  return cx(
    "inline-flex shrink-0 select-none items-center justify-center rounded-full transition-colors duration-150 disabled:pointer-events-none",
    tone === "onHeader" ? FOCUS_RING_ON_HEADER : FOCUS_RING,
    ICON_BUTTON_SIZE[size],
    ICON_BUTTON_TONE[tone],
    className,
  );
}

/** A big radio/checkbox choice (a card the whole label is): selected = tint + check (the caller adds the check), never colour alone. */
export function optionCardClasses(selected: boolean, className?: string): string {
  return cx(
    "flex min-h-11 cursor-pointer select-none items-center justify-center gap-1.5 rounded-aq-md border px-3 py-2 text-center text-sm font-medium transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
    selected ? "border-primary bg-primary-tint text-primary-text" : "border-input-border bg-card text-foreground hover:bg-surface",
    className,
  );
}

/** A button that reads as a text link ("Reset", "Show the units", a breadcrumb part). */
const TEXT_BUTTON_TONE = { primary: "text-primary-text", muted: "text-muted hover:text-primary-text", danger: "text-error-text" } as const;
export function textButtonClasses({ tone = "primary", size = "sm", className }: { tone?: "primary" | "muted" | "danger"; size?: "sm" | "xs"; className?: string } = {}): string {
  return cx(
    "inline-flex items-center gap-1 rounded-aq-xs font-medium hover:underline",
    size === "xs" ? "text-xs" : "text-sm",
    FOCUS_RING,
    TEXT_BUTTON_TONE[tone],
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
