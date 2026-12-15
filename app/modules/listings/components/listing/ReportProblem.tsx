import { Check, Flag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, inputClasses, optionCardClasses, TextButton, useT } from "~/kernel";
import { REPORT_NOTE_MAX, REPORT_REASONS, type ReportReason } from "~/modules/listings/schemas/reports";

type State = { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "error"; code: "already_reported" | "rate_limited" | "generic" };

/**
 * "أبلغ عن خطأ / Report a problem with this listing" (SPEC §10, flag `listing_reports`): a link that opens a small
 * dialog with the five reasons and an optional note (≤ 500 characters). Visitors may report too. The report never
 * changes the listing: it goes to the supervisor's queue. Rendered only while the flag is on.
 */
export function ReportProblem({ listingId }: { listingId: number }) {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const submit = async () => {
    if (!reason) return;
    setState({ kind: "sending" });
    try {
      const res = await fetch(`/api/v1/listings/${listingId}/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ reason, note: note.trim() || undefined }),
      });
      if (res.ok) return setState({ kind: "sent" });
      const code = res.status === 409 ? "already_reported" : res.status === 429 ? "rate_limited" : "generic";
      setState({ kind: "error", code });
    } catch {
      setState({ kind: "error", code: "generic" });
    }
  };

  const close = () => {
    setOpen(false);
    if (state.kind === "sent") {
      setReason(null);
      setNote("");
      setState({ kind: "idle" });
    }
  };

  return (
    <>
      <TextButton tone="muted" onClick={() => setOpen(true)} className="self-start">
        <Flag aria-hidden="true" className="size-4" strokeWidth={1.75} />
        {t("detail.report.open")}
      </TextButton>
      <dialog
        ref={dialogRef}
        onClose={close}
        aria-labelledby="report-title"
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-aq-xl border border-border bg-card p-0 text-foreground shadow-lg backdrop:bg-ink/50"
      >
        {open && (
          <div className="flex flex-col gap-4 p-5 md:p-6">
            <h2 id="report-title" className="text-xl font-semibold">
              {t("detail.report.title")}
            </h2>
            {state.kind === "sent" ? (
              <>
                <p role="status" className="flex items-start gap-2">
                  <Check aria-hidden="true" className="mt-1 size-4 shrink-0 text-success" strokeWidth={1.75} />
                  {t("detail.report.sent")}
                </p>
                <div className="flex justify-end">
                  <Button onClick={close} autoFocus>
                    {t("detail.report.close")}
                  </Button>
                </div>
              </>
            ) : (
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <p className="text-sm text-muted">{t("detail.report.intro")}</p>
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-2 text-sm font-semibold">{t("detail.report.reasonLabel")}</legend>
                  {REPORT_REASONS.map((r) => (
                    <label key={r} className={optionCardClasses(reason === r, "justify-start text-start")}>
                      <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="sr-only" />
                      {reason === r && <Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
                      {t(`detail.report.reasons.${r}`)}
                    </label>
                  ))}
                </fieldset>
                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-semibold">
                    {t("detail.report.noteLabel")} <span className="font-normal text-muted">{t("detail.report.optional")}</span>
                  </span>
                  <textarea
                    name="note"
                    rows={3}
                    maxLength={REPORT_NOTE_MAX}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className={inputClasses(false, "min-h-24 py-2", "area")}
                  />
                  <span className="text-xs text-muted tabular-nums">
                    <bdi>
                      {note.length} / {REPORT_NOTE_MAX}
                    </bdi>
                  </span>
                </label>
                <p className="text-xs text-muted">{t("detail.report.privacy")}</p>
                <p role="status" aria-live="polite" className="text-sm text-error-text">
                  {state.kind === "error" ? t(`detail.report.errors.${state.code}`) : ""}
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="secondary" onClick={close}>
                    {t("detail.report.cancel")}
                  </Button>
                  <Button type="submit" disabled={!reason} loading={state.kind === "sending"}>
                    {t("detail.report.submit")}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
