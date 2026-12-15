import { CircleAlert } from "lucide-react";
import { useId, type InputHTMLAttributes } from "react";
import { cx, inputClasses } from "./classes";

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  name: string;
  hint?: string;
  /** Translated error message for this field. */
  error?: string;
  /** The compact field of the back office and dense forms: 44 px on mobile and 36 px from `md`, full width (default: 46 px). */
  compact?: boolean;
}

/**
 * Labelled input (SPEC §14.3): 46 px, radius 12, 1.5 px `input-border`; focus shows the `ring` border and a 3 px
 * halo; an error shows the `error` border, an icon and the message. Linked for screen readers.
 */
export function TextField({ label, hint, error, compact = false, className, ...input }: TextFieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy} className={inputClasses(Boolean(error), compact ? cx("w-full", className) : className, compact ? "sm" : "md")} {...input} />
      {hint && (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="flex items-start gap-1.5 text-sm text-error-text">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
