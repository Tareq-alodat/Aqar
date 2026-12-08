import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "./classes";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Full width. */
  block?: boolean;
  /** Shows a spinner in place of the label and keeps the width (the label stays, invisible). */
  loading?: boolean;
}

/**
 * The button (SPEC §14.3): heights 36 / 44 / 52, one `primary` per view, `accent` only for "Add listing". Loading
 * disables it, sets `aria-busy` and swaps the label for a 16 px spinner without changing the width.
 */
export function Button({ variant = "primary", size = "md", block, loading, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClasses({ variant, size, block, className })} {...rest}>
      <span className={`inline-flex items-center justify-center gap-2 ${loading ? "invisible" : ""}`}>{children}</span>
      {loading && <Loader2 aria-hidden="true" data-spinner className="absolute size-4 animate-spin" strokeWidth={1.75} />}
    </button>
  );
}
