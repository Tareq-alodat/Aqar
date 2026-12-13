import { LayoutPanelTop } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, TextButton, useT } from "~/kernel";
import { MAX_UPLOAD_BYTES } from "~/kernel/shared";
import type { DraftView } from "~/modules/listings/schemas/listingForm";
import { MAX_FLOOR_PLANS } from "~/modules/listings/schemas/reports";
import { ApiError, deleteImage, resizeForUpload, uploadImage } from "./api";
import { card } from "./types";

type Plans = DraftView["floorPlans"];

const ERROR_KEYS: Record<string, string> = {
  image_unsupported: "unsupported",
  image_too_large: "too_large",
  image_invalid: "invalid",
  too_many_floor_plans: "too_many",
  rate_limited: "rate_limited",
};

/**
 * Optional floor plans on the photos step (SPEC §4.4, UI-3): up to 3 images through the same pipeline as photos
 * (resized in the browser, re-encoded to WebP on the server, no file name kept). They never become the cover, do
 * not count toward the 20 photos and are not needed to submit. Part of the listing-intake wizard: shown only with
 * its flag on (the server refuses the upload otherwise).
 */
export function FloorPlans({ draft, onPlans }: { draft: DraftView; onPlans: (plans: Plans) => void }) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<{ name: string; progress: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const plans = draft.floorPlans;
  // Latest plans for the upload loop (which outlives a render).
  const latest = useRef(plans);
  useEffect(() => {
    latest.current = plans;
  }, [plans]);

  const messageFor = (error: unknown, name: string) => {
    const code = error instanceof ApiError ? ERROR_KEYS[error.code] : undefined;
    return t(`wizard.floorPlans.errors.${code ?? "generic"}`, { name, max: MAX_FLOOR_PLANS });
  };

  const addFiles = async (files: FileList) => {
    const problems: string[] = [];
    for (const file of [...files]) {
      if (latest.current.length >= MAX_FLOOR_PLANS) {
        problems.push(t("wizard.floorPlans.errors.too_many", { max: MAX_FLOOR_PLANS }));
        break;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        problems.push(t("wizard.floorPlans.errors.too_large", { name: file.name }));
        continue;
      }
      setBusy({ name: file.name, progress: 0 });
      try {
        const blob = await resizeForUpload(file);
        const plan = await uploadImage(draft.id, blob, (p) => setBusy({ name: file.name, progress: p }), "floor_plan");
        latest.current = [...latest.current, plan];
        onPlans(latest.current);
      } catch (error) {
        problems.push(messageFor(error, file.name));
      }
    }
    setBusy(null);
    setErrors(problems);
  };

  const remove = async (imageId: number) => {
    const previous = latest.current;
    onPlans(previous.filter((p) => p.id !== imageId));
    try {
      await deleteImage(draft.id, imageId);
    } catch (error) {
      onPlans(previous);
      setErrors([messageFor(error, "")]);
    }
  };

  return (
    <section className={card} aria-labelledby="floor-plans-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="floor-plans-title" className="flex items-center gap-2 text-lg font-semibold">
          <LayoutPanelTop aria-hidden="true" className="size-5 text-primary-text" strokeWidth={1.75} />
          {t("wizard.floorPlans.heading")} <span className="text-sm font-normal text-muted">{t("wizard.floorPlans.optional")}</span>
        </h2>
        <span className="text-sm text-muted tabular-nums">{t("wizard.floorPlans.count", { count: plans.length, max: MAX_FLOOR_PLANS })}</span>
      </div>
      <p className="mb-3 text-sm text-muted">{t("wizard.floorPlans.hint", { max: MAX_FLOOR_PLANS })}</p>
      <input
        ref={inputRef}
        id="floor-plans-file"
        name="floorPlans"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          if (e.target.files) void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <Button variant="secondary" disabled={!!busy || plans.length >= MAX_FLOOR_PLANS} onClick={() => inputRef.current?.click()}>
        {t("wizard.floorPlans.add")}
      </Button>
      <div aria-live="polite" className="mt-3">
        {busy && (
          <div className="flex flex-col gap-1">
            <span className="text-sm">{t("wizard.photos.uploading", { name: busy.name })}</span>
            <progress max={1} value={busy.progress} className="h-2 w-full max-w-sm accent-primary" />
          </div>
        )}
        {errors.map((e, i) => (
          <p key={i} className="text-sm text-error-text">
            {e}
          </p>
        ))}
      </div>
      {plans.length > 0 && (
        <ol className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {plans.map((p, i) => (
            <li key={p.id} className="flex flex-col overflow-hidden rounded-aq-md border border-border bg-card">
              <div className="aspect-[4/3] bg-surface p-2">
                <img src={p.thumbnailUrl} alt={t("wizard.floorPlans.plan", { n: i + 1 })} className="size-full object-contain" />
              </div>
              <div className="flex justify-end p-1.5">
                <TextButton tone="danger" onClick={() => void remove(p.id)} aria-label={`${t("wizard.photos.delete")} — ${t("wizard.floorPlans.plan", { n: i + 1 })}`}>
                  {t("wizard.photos.delete")}
                </TextButton>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
