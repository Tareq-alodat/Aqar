import { Sparkles } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Badge, Button, formatPrice, Notice, TextButton, useLocale, useT } from "~/kernel";
import { ltrIsolate } from "~/kernel/shared";
import { ASSISTANT_FIELD_DEFS, ASSISTANT_TEXT_MAX, ASSISTANT_TEXT_MIN, assistantCurrentValue, assistantFieldSchema, type AssistantField, type AssistantProposal, type AssistantValue } from "~/modules/listings/schemas/assistant";
import type { DraftView } from "~/modules/listings/schemas/listingForm";
import { ApiError, extractFromText } from "./api";
import { card, textareaField } from "./types";

/**
 * Listing assistant (SPEC §37.3; listing intake phase 2): paste an ad, review what it read, confirm each value.
 * - `AssistantPaste` (details step): the text box. Nothing is saved; the text is not kept.
 * - `AssistantSuggestions` (each step): that step's suggestions, each confirmed or discarded by the lister. A
 *   confirmed value is saved through the ordinary autosave, with the same checks as typing it.
 * - `AssistantFilled` (review step): the fields the lister confirmed from the assistant (the §7 marks).
 */

/** A field's value as text in the page language (enums through their existing labels). */
export function useAssistantValue(currency: string, decimals: number) {
  const t = useT();
  const locale = useLocale();
  return (field: AssistantField, value: AssistantValue | null): ReactNode => {
    if (value === null) return t("listingAssistant.empty");
    const def = ASSISTANT_FIELD_DEFS[field];
    const kind = def.kind;
    if (kind === "money") return <bdi>{formatPrice(Number(value), currency, decimals, locale)}</bdi>;
    if (kind === "boolean") return t(value ? "listingAssistant.yes" : "listingAssistant.no");
    if (kind === "date") return ltrIsolate(String(value));
    if (kind === "decimal" || kind === "integer" || kind === "text") return String(value);
    const key = field.includes(".") ? field.split(".")[1]! : field;
    const labels: Record<string, string> = {
      furnished: "listingIntake.furnishing",
      landZoning: "landZoning",
      apartmentStyle: "apartmentStyles",
      areaBasis: "listingIntake.areaBasis",
      landAreaBasis: "listingIntake.areaBasis",
    };
    return t(`${labels[key] ?? `listingIntake.${key}`}.${String(value)}`);
  };
}

export function AssistantPaste({
  listingId,
  status,
  onProposals,
}: {
  listingId: number;
  status: { dailyLimit: number; remainingToday: number };
  onProposals: (proposals: AssistantProposal[]) => void;
}) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(status.remainingToday);
  const [result, setResult] = useState<{ found: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tooShort = text.trim().length < ASSISTANT_TEXT_MIN;

  const read = async () => {
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const r = await extractFromText(listingId, text);
      setRemaining(r.remainingToday);
      setResult({ found: r.proposals.length });
      onProposals(r.proposals);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "generic";
      if (code === "assistant_daily_limit") setRemaining(0);
      setError(t(`listingAssistant.errors.${["assistant_daily_limit", "assistant_failed", "invalid_input"].includes(code) ? code : "generic"}`, { max: status.dailyLimit }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={card} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="mb-1 flex items-center gap-2 text-lg font-semibold">
        <Sparkles aria-hidden="true" className="size-5 text-primary-text" strokeWidth={1.75} />
        {t("listingAssistant.heading")}
      </h2>
      <p className="mb-3 text-sm text-muted">{t("listingAssistant.hint")}</p>
      <label htmlFor={`${id}-text`} className="mb-1.5 block text-sm font-medium">
        {t("listingAssistant.label")}
      </label>
      <textarea
        id={`${id}-text`}
        value={text}
        rows={5}
        dir="auto"
        maxLength={ASSISTANT_TEXT_MAX}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={`${id}-privacy`}
        className={textareaField}
      />
      <p id={`${id}-privacy`} className="mt-1.5 text-xs text-muted">
        {t("listingAssistant.privacy")}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => void read()} loading={busy} disabled={tooShort || remaining <= 0}>
          {t("listingAssistant.read")}
        </Button>
        <span className="text-xs text-muted">{t("listingAssistant.remaining", { count: remaining })}</span>
      </div>
      <div aria-live="polite" className="mt-3 empty:hidden">
        {result && <Notice tone={result.found ? "success" : "info"}>{result.found ? t("listingAssistant.found", { count: result.found }) : t("listingAssistant.foundNone")}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </section>
  );
}

export function AssistantSuggestions({
  proposals,
  draft,
  currency,
  decimals,
  onConfirm,
  onDiscard,
}: {
  proposals: AssistantProposal[];
  draft: Pick<DraftView, "details" | "intake">;
  currency: string;
  decimals: number;
  onConfirm: (p: AssistantProposal) => void;
  onDiscard: (p: AssistantProposal) => void;
}) {
  const t = useT();
  const id = useId();
  const show = useAssistantValue(currency, decimals);
  if (!proposals.length) return null;
  return (
    <section className={`${card} border-primary-text`} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="mb-1 flex items-center gap-2 font-semibold">
        <Sparkles aria-hidden="true" className="size-4 text-primary-text" strokeWidth={1.75} />
        {t("listingAssistant.suggestions.heading")}
      </h2>
      <p className="mb-3 text-sm text-muted">{t("listingAssistant.suggestions.hint")}</p>
      <ul className="flex flex-col divide-y divide-border">
        {proposals.map((p) => {
          const current = assistantCurrentValue(draft, p.field);
          return (
            <li key={p.field} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm">
                  <span className="font-medium">{t(`listingAssistant.fields.${p.field}`)}:</span> {show(p.field, p.value)}
                </p>
                <p className="text-xs text-muted">
                  {t("listingAssistant.suggestions.quote", { quote: `\u2068${p.quote}\u2069` })}
                  {current !== null && <> · {t("listingAssistant.suggestions.current")} {show(p.field, current)}</>}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => onConfirm(p)} aria-label={t("listingAssistant.suggestions.confirmField", { field: t(`listingAssistant.fields.${p.field}`) })}>
                  {t("listingAssistant.suggestions.confirm")}
                </Button>
                <TextButton tone="muted" onClick={() => onDiscard(p)} aria-label={t("listingAssistant.suggestions.discardField", { field: t(`listingAssistant.fields.${p.field}`) })}>
                  {t("listingAssistant.suggestions.discard")}
                </TextButton>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The review step's "assistant filled" marks (SPEC §7): what the lister confirmed and has not changed since. */
export function AssistantFilled({ draft, currency, decimals }: { draft: DraftView; currency: string; decimals: number }) {
  const t = useT();
  const id = useId();
  const show = useAssistantValue(currency, decimals);
  const entries = Object.entries(draft.assistantFilled).flatMap(([k, v]) => {
    const f = assistantFieldSchema.safeParse(k);
    return f.success ? [[f.data, v] as const] : [];
  });
  if (!entries.length) return null;
  return (
    <section className={card} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="mb-1 flex items-center gap-2 text-lg font-semibold">
        {t("listingAssistant.filled.heading")}
        <Badge tone="primary" icon={Sparkles}>
          {t("listingAssistant.filled.mark")}
        </Badge>
      </h2>
      <p className="mb-3 text-sm text-muted">{t("listingAssistant.filled.hint")}</p>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {entries.map(([field, value]) => (
          <div key={field} className="flex justify-between gap-3 border-b border-border py-1.5">
            <dt className="text-muted">{t(`listingAssistant.fields.${field}`)}</dt>
            <dd className="text-end font-medium">{show(field, value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
