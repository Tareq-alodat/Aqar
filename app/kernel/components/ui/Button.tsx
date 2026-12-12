import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, Ref } from "react";
import { buttonClasses, iconButtonClasses, textButtonClasses, type ButtonSize, type ButtonVariant, type IconButtonTone, type ICON_BUTTON_SIZE } from "./classes";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Full width. */
  block?: boolean;
  /** Fully rounded (the search and "Near me" pills). */
  pill?: boolean;
  /** Shows a spinner in place of the label and keeps the width (the label stays, invisible). */
  loading?: boolean;
}

/**
 * The button (SPEC §14.3): heights 36 / 44 / 52, one `primary` per view, `accent` only for "Add listing". Loading
 * disables it, sets `aria-busy` and swaps the label for a 16 px spinner without changing the width.
 */
export function Button({ variant = "primary", size = "md", block, pill, loading, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClasses({ variant, size, block, pill, className })} {...rest}>
      <span className={`inline-flex items-center justify-center gap-2 ${loading ? "invisible" : ""}`}>{children}</span>
      {loading && <Loader2 aria-hidden="true" data-spinner className="absolute size-4 animate-spin" strokeWidth={1.75} />}
    </button>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "title"> {
  /** The accessible name, also the tooltip (an icon button always has one). */
  label: string;
  size?: keyof typeof ICON_BUTTON_SIZE;
  tone?: IconButtonTone;
  /** The button element (a menu returns focus to its trigger). */
  ref?: Ref<HTMLButtonElement>;
}

/** An icon-only button (44 px on mobile, 36 px from md): close, clear, remove. The icon goes in as the child. */
export function IconButton({ label, size = "md", tone = "default", className, children, type = "button", ...rest }: IconButtonProps) {
  return (
    <button type={type} aria-label={label} title={label} className={iconButtonClasses({ size, tone, className })} {...rest}>
      {children}
    </button>
  );
}

interface TextButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: "primary" | "muted" | "danger";
  size?: "sm" | "xs";
}

/** A button that looks like a text link: "Reset", "Show the units", a breadcrumb part. */
export function TextButton({ tone = "primary", size = "sm", className, type = "button", ...rest }: TextButtonProps) {
  return <button type={type} className={textButtonClasses({ tone, size, className })} {...rest} />;
}
