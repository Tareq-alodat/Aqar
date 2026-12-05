import { useRef, useState } from "react";
import { data, Link, useLoaderData } from "react-router";
import { Notice } from "~/kernel/components/backoffice/parts";
import type { FieldErrors } from "~/components/form/api";
import { StepDetails } from "~/components/form/StepDetails";
import { StepLocation } from "~/components/form/StepLocation";
import { StepPhotos, type PhotoApi } from "~/components/form/StepPhotos";
import { TypeChoices } from "~/components/form/StepType";
import { card, primaryButton } from "~/components/form/types";
import { useLocale, useT } from "~/kernel/i18n/useT";
import type { DetailsStep, DraftView, LocationStep, TypeStep } from "~/shared/schemas/listingForm";
import { langParamsSchema } from "~/kernel/shared/schemas/routeParams";
import { BACKOFFICE_HEADERS, idParam, requireStaff } from "~/kernel/utils/backoffice.server";
import { getReview, ModerationError } from "~/utils/backofficeServices.server";
import { wizardFormData } from "~/utils/submission.server";
import type { Route } from "./+types/backoffice-listing-edit";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Staff edit of a listing (SPEC §9, milestone 7d): the assignee or the super_admin changes any field of a
 * pending or published listing with the wizard's steps, then saves once — one audit entry and one
 * notification to the lister per save. A published listing's price is changed only through a price
 * proposal (review screen). Photos can be removed or reordered, not added.
 */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  const lang = langParamsSchema.safeParse(params);
  if (!lang.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const { db } = context.services.backoffice;
  let review;
  try {
    review = await getReview(db, staff, id);
  } catch (error) {
    if (error instanceof ModerationError && error.code === "not_found") throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
    throw error;
  }
  if (!review.canEdit) throw data(null, { status: 403, headers: BACKOFFICE_HEADERS });
  const { info: _info, ...form } = await wizardFormData(db, review.listing.countryCode, lang.data.lang);
  return data({ draft: review.listing, status: review.status, form }, { headers: BACKOFFICE_HEADERS });
}

type Pending = { type?: TypeStep; location?: LocationStep; details?: DetailsStep };

async function api<T>(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; json: T & { error?: string } }> {
  const res = await fetch(`/api/v1/backoffice/listings${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const json = res.status === 204 ? ({} as T & { error?: string }) : ((await res.json().catch(() => ({}))) as T & { error?: string });
  return { ok: res.ok, status: res.status, json };
}

export default function StaffListingEdit() {
  const t = useT();
  const locale = useLocale();
  const loaded = useLoaderData<typeof loader>();
  const [draft, setDraft] = useState<DraftView>(loaded.draft);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<"idle" | "dirty" | "saving" | "saved" | "error" | "conflict">("idle");
  const [version, setVersion] = useState(0);
  const pending = useRef<Pending>({});
  const updatedAt = useRef(loaded.draft.updatedAt);
  const published = loaded.status === "published";
  const base = `/${locale}/backoffice/listings/${draft.id}`;

  const queue = <K extends keyof Pending>(step: K, value: NonNullable<Pending[K]>) => {
    pending.current = { ...pending.current, [step]: { ...(pending.current[step] ?? {}), ...value } };
    setStatus("dirty");
  };

  const save = async () => {
    const steps = (["type", "location", "details"] as const).filter((s) => pending.current[s]).map((s) => ({ step: s, data: pending.current[s] }));
    if (!steps.length) return;
    setStatus("saving");
    const res = await api<{ draft: DraftView; fieldErrors: FieldErrors }>("PATCH", `/${draft.id}`, { expectedUpdatedAt: updatedAt.current, steps });
    if (res.ok) {
      pending.current = {};
      updatedAt.current = res.json.draft.updatedAt;
      setDraft(res.json.draft);
      setErrors(res.json.fieldErrors);
      setVersion((v) => v + 1);
      setStatus("saved");
    } else {
      setStatus(res.json.error === "edit_conflict" ? "conflict" : "error");
    }
  };

  // Photos are saved at once (remove / reorder), and move the version forward.
  const photoApi: PhotoApi = {
    uploadImage: null,
    deleteImage: async (id, imageId) => {
      const res = await api<object>("DELETE", `/${id}/images/${imageId}`);
      if (!res.ok) throw new Error(res.json.error ?? "generic");
      await refresh();
    },
    reorderImages: async (id, ids) => {
      const res = await api<object>("PUT", `/${id}/images/order`, { ids });
      if (!res.ok) throw new Error(res.json.error ?? "generic");
      await refresh();
    },
  };
  const refresh = async () => {
    const res = await fetch(`/api/v1/backoffice/listings/${draft.id}`, { credentials: "same-origin" });
    if (res.ok) {
      const body = (await res.json()) as { review: { listing: DraftView } };
      updatedAt.current = body.review.listing.updatedAt;
    }
  };

  return (
    <article className="flex flex-col gap-5">
      <Link to={base} className="text-sm text-primary-text hover:underline">
        {t("staffEdit.back")}
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("staffEdit.title", { id: draft.id })}</h1>
          <p className="mt-1 text-sm text-muted">{t("staffEdit.intro")}</p>
        </div>
        <div className="flex items-center gap-3">
          <span aria-live="polite" className={`text-sm ${status === "error" || status === "conflict" ? "text-error-text" : "text-muted"}`}>
            {status !== "idle" && t(`staffEdit.status.${status}`)}
          </span>
          <button type="button" onClick={() => void save()} disabled={status !== "dirty"} className={primaryButton}>
            {t("staffEdit.save")}
          </button>
        </div>
      </header>
      {status === "conflict" && <Notice tone="error">{t("staffEdit.conflict")}</Notice>}

      <section className={card}>
        <h2 className="mb-4 text-lg font-semibold">{t("wizard.type.heading")}</h2>
        <TypeChoices key={`type-${version}`} value={draft} onChange={(v) => queue("type", v)} />
      </section>
      <StepLocation key={`location-${version}`} data={loaded.form} draft={draft} errors={errors} onSave={(v) => queue("location", v)} />
      <StepDetails
        key={`details-${version}-${draft.propertyType}`}
        draft={draft}
        currency={loaded.form.country.currency}
        decimals={loaded.form.country.currencyDecimals}
        errors={errors}
        priceLocked={published}
        onSave={(v) => queue("details", v)}
      />
      <StepPhotos draft={draft} api={photoApi} onImages={(images) => setDraft((d) => ({ ...d, images }))} />

      <div className="flex justify-end">
        <button type="button" onClick={() => void save()} disabled={status !== "dirty"} className={primaryButton}>
          {t("staffEdit.save")}
        </button>
      </div>
    </article>
  );
}
