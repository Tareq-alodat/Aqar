import { lazy, Suspense, useMemo, useState, useSyncExternalStore } from "react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { HighlightedText, StatusBadge, Warning } from "~/modules/moderation/components/moderation";
import { joinList } from "~/kernel";
import { backofficeErrorText, BO_ROW, BO_TABLE, BO_TH, boCellClasses, Button, buttonClasses, Card, Chip, Notice, PrimaryButton, SelectField, TextAreaField, useBackofficeDensity } from "~/kernel";
import { FeatureGrid, IntakeSummary, intakeStated } from "~/modules/listings";
import { Gallery } from "~/modules/listings";
import { useTheme } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { RETURN_FIELD_KEYS } from "~/kernel/shared";
import { LAND_ZONINGS, PROPERTY_GROUPS, typesInGroup, type PropertyType } from "~/modules/listings/shared";
import { dirFor } from "~/kernel/shared";
import { approveSchema, dlsCheckSchema, issueCodes, priceProposalSchema, reassignSchema, rejectSchema, returnSchema, typeCorrectionSchema } from "~/modules/moderation/schemas/backoffice";
import { IdentifierPanel, identifierWarnings, PriceProposalPanel } from "~/modules/moderation/components/ListingTools";
import { RiskFlagsPanel } from "~/modules/risk";
import { decideFlagSchema, duplicateMatchDecisionSchema, raiseFlagSchema } from "~/modules/risk/shared";
import { DuplicateMatchesPanel, type MatchResult } from "~/modules/moderation/components/DuplicateMatches";
import { matchLinkSchema } from "~/modules/moderation/schemas/backoffice";
import { formatPrice } from "~/kernel";
import { auditContext, BACKOFFICE_HEADERS, idParam, requireStaff } from "~/kernel/index.server";
import {
  approveListing,
  AssignmentError,
  correctListingType,
  decideDuplicateMatch,
  decideListingFlag,
  duplicateMatches,
  linkToSameListerProperty,
  raiseListingFlag,
  DlsError,
  listingProposals,
  proposePrice,
  recordDlsCheck,
  StaffEditError,
  getReview,
  mapStyles,
  ModerationError,
  reassignListing,
  rejectListing,
  returnListing,
  viewListerPhone,
} from "~/modules/moderation/backofficeServices.server";
import type { Route } from "./+types/backoffice-listing";

const PinMap = lazy(() => import("~/modules/listings/components/form/PinMap"));
const noSubscribe = () => () => {};

export function headers() {
  return BACKOFFICE_HEADERS;
}

const notFound = () => data(null, { status: 404, headers: BACKOFFICE_HEADERS });

/**
 * Review one listing (SPEC §9): every field, photos, the true pin and private address fields
 * (staff in scope only — never cached), contact details found in the text (§8.1), the full
 * history, and the decisions. Out of scope → 404.
 */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  try {
    const db = context.services.backoffice.db;
    const review = await getReview(db, staff, id);
    // Price proposals (milestone 7d): a published listing's price is changed only by the lister accepting one.
    const proposals = review.status === "published" && review.canEdit ? await listingProposals(db, id) : null;
    // The duplicate-match screen (SPEC §40.1a): null while the match check is off for the listing's country.
    const matches = await duplicateMatches(db, staff, id);
    return data(
      { review, proposals, matches, role: staff.role, styles: mapStyles() },
      { headers: BACKOFFICE_HEADERS },
    );
  } catch (error) {
    if (error instanceof ModerationError && error.code === "not_found") throw notFound();
    throw error;
  }
}

type Intent = "approve" | "reject" | "return" | "reassign" | "type" | "dls" | "propose" | "phone" | "flag" | "flagDecision" | "matchDecision" | "matchLink";
type DecisionResult = { intent: Exclude<Intent, "phone">; ok: boolean; error?: string; fields?: Record<string, string>; flagId?: number };
type ActionResult = DecisionResult | { intent: "phone"; ok: true; phone: string | null };

export async function action({ params, request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  const { db, phoneSecrets } = context.services.backoffice;
  const ctx = auditContext(context);
  const form = await request.formData();
  const intent = form.get("intent") as Intent | null;
  const reply = (body: ActionResult, status = 200) => data<ActionResult>(body, { status, headers: BACKOFFICE_HEADERS });
  const str = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : undefined);

  try {
    switch (intent) {
      case "approve": {
        const input = approveSchema.safeParse({
          confirmLocation: str("confirmLocation"),
          confirmContactDetails: str("confirmContactDetails"),
          confirmLicenseRenewal: str("confirmLicenseRenewal"),
          confirmDanger: str("confirmDanger"),
          dangerNote: str("dangerNote"),
          note: str("note"),
        });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await approveListing(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "reject": {
        const input = rejectSchema.safeParse({ reason: str("reason"), note: str("note") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await rejectListing(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "return": {
        const input = returnSchema.safeParse({ reason: str("reason"), fields: form.getAll("fields"), note: str("note") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await returnListing(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "reassign": {
        if (staff.role !== "super_admin") return reply({ intent, ok: false, error: "forbidden" }, 403);
        const input = reassignSchema.safeParse({ supervisorId: str("supervisorId"), reason: str("reason") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await reassignListing(db, staff, id, { ...input.data, ...ctx });
        return reply({ intent, ok: true });
      }
      case "type": {
        const input = typeCorrectionSchema.safeParse({ propertyType: str("propertyType"), landZoning: str("landZoning") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await correctListingType(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "dls": {
        const identifierId = Number(str("identifierId"));
        const input = dlsCheckSchema.safeParse({ adminPricePerSqm: str("adminPricePerSqm"), dlsAreaSqm: str("dlsAreaSqm"), lng: str("lng"), lat: str("lat"), note: str("note") });
        if (!input.success || !Number.isInteger(identifierId) || identifierId <= 0) return reply({ intent, ok: false, fields: input.success ? { identifierId: "invalid_input" } : issueCodes(input.error) }, 400);
        const { lng, lat, ...rest } = input.data;
        await recordDlsCheck(db, staff, id, identifierId, { ...rest, point: { lng, lat } }, ctx);
        return reply({ intent, ok: true });
      }
      case "propose": {
        const input = priceProposalSchema.safeParse({ price: str("price"), reason: str("reason") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await proposePrice(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      // Risk flags (SPEC §31): staff in scope, never on their own listing; the lister is not told.
      case "flag": {
        const input = raiseFlagSchema.safeParse({ level: str("level"), reason: str("reason") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await raiseListingFlag(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "flagDecision": {
        const input = decideFlagSchema.safeParse({ flagId: str("flagId"), decision: str("decision"), reason: str("reason") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error), flagId: Number(str("flagId")) || undefined }, 400);
        try {
          await decideListingFlag(db, staff, id, input.data, ctx);
        } catch (error) {
          if (error instanceof ModerationError && error.code !== "not_found") return reply({ intent, ok: false, error: error.code, flagId: input.data.flagId }, error.code === "own_listing" ? 403 : 409);
          throw error;
        }
        return reply({ intent, ok: true });
      }
      // The duplicate-match screen (SPEC §40.1a): the decisions that clear a match, and the same-lister link.
      case "matchDecision": {
        const input = duplicateMatchDecisionSchema.safeParse({ decision: str("decision"), reason: str("reason") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await decideDuplicateMatch(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "matchLink": {
        const input = matchLinkSchema.safeParse({ targetListingId: str("targetListingId"), reason: str("reason") });
        if (!input.success) return reply({ intent, ok: false, fields: issueCodes(input.error) }, 400);
        await linkToSameListerProperty(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "phone": {
        // Shown in this response only (private, no-store); the view is audited.
        return reply({ intent, ok: true, phone: await viewListerPhone(db, staff, id, phoneSecrets, ctx) });
      }
      default:
        throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
    }
  } catch (error) {
    if (error instanceof ModerationError || error instanceof AssignmentError || error instanceof DlsError || error instanceof StaffEditError) {
      if (error.code === "not_found") throw notFound();
      return reply({ intent: intent as Exclude<Intent, "phone">, ok: false, error: error.code }, error.code === "forbidden" || error.code === "own_listing" || error.code === "not_assignee" ? 403 : 409);
    }
    throw error;
  }
}

export default function ListingReview() {
  const t = useT();
  const locale = useLocale();
  const theme = useTheme();
  const { density } = useBackofficeDensity();
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const { review: r, proposals, matches, role, styles } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting" ? navigation.formData?.get("intent") : null;
  const res = (intent: Exclude<Intent, "phone">) => (result && result.intent === intent ? (result as DecisionResult) : undefined);
  const l = r.listing;
  const d = l.details;
  const lang = (ar: string, en: string) => (locale === "ar" ? ar : en);
  const titleKey = locale === "ar" ? (d.titleAr ? "title_ar" : "title_en") : d.titleEn ? "title_en" : "title_ar";
  const title = (titleKey === "title_ar" ? d.titleAr : d.titleEn) || t("moderation.review.untitled");
  const controlLabels = useMemo(
    () => ({
      "NavigationControl.ZoomIn": t("map.controls.zoomIn"),
      "NavigationControl.ZoomOut": t("map.controls.zoomOut"),
      "AttributionControl.ToggleAttribution": t("map.controls.attribution"),
      "Map.Title": t("moderation.review.mapLabel"),
    }),
    [t],
  );
  const decided = (["approve", "reject", "return"] as const).find((i) => res(i)?.ok);
  const phone = result?.intent === "phone" ? result : undefined;

  return (
    <article className="flex flex-col gap-5">
      <Link to={`/${locale}/backoffice/listings`} className="text-sm text-primary-text hover:underline">
        {t("moderation.review.back")}
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">
            <HighlightedText text={title} spans={r.contacts[titleKey]} />
          </h1>
          <p className="mt-1 text-sm text-muted">
            {t("moderation.review.ref", { id: l.id })} · {t(`propertyTypes.${l.propertyType}`)} · {t(`listing.types.${l.listingType}`)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {r.canEdit && (
            <Link to={`/${locale}/backoffice/listings/${l.id}/edit`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
              {t("staffEdit.open")}
            </Link>
          )}
          <StatusBadge status={r.status} />
        </div>
      </header>

      {decided && <Notice tone="success">{t(`moderation.actions.done.${decided}`)}</Notice>}
      {res("reassign")?.ok && <Notice tone="success">{t("moderation.actions.done.reassign")}</Notice>}
      {r.blocked && !decided && <Notice>{t(`moderation.review.blocked.${r.blocked}`)}</Notice>}
      {r.statusReason && (
        <Notice>
          {t("moderation.review.statusReason")} <bdi>{r.statusReason === "duplicate_match" ? t("matches.returnReason") : r.statusReason}</bdi>
          {r.returnedFields.length > 0 && ` ${t("moderation.review.returnedFields", { fields: joinList(r.returnedFields.map((f) => t(`moderation.fields.${f}`)), locale) })}`}
        </Notice>
      )}
      {r.riskFlags.open.some((f) => f.level !== "info") && (
        <Warning>
          <a href="#risk-flags" className="underline">
            {t("risk.summary", { count: r.riskFlags.open.filter((f) => f.level !== "info").length })}
          </a>
        </Warning>
      )}
      {res("type")?.ok && <Notice tone="success">{t("moderation.typeReview.saved")}</Notice>}
      {Object.keys(r.contacts).length > 0 && <Warning>{t("moderation.review.contactFlag")}</Warning>}
      {/* DLS numbers missing is not a risk flag (SPEC §31.2): the lister is told about it. */}
      {identifierWarnings(r.identifiers)
        .filter((w) => w === "needsDls")
        .map((w) => (
          <Warning key={w}>{t(`dls.warnings.${w}`)}</Warning>
        ))}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <RiskFlagsPanel
            flags={r.riskFlags}
            canAct={r.canFlag}
            office={r.submitterLicense ? lang(r.submitterLicense.nameAr, r.submitterLicense.nameEn ?? r.submitterLicense.nameAr) : null}
            decimals={r.currencyDecimals}
            busy={busy}
            result={result && (result.intent === "flag" || result.intent === "flagDecision") ? (result as DecisionResult & { intent: "flag" | "flagDecision" }) : undefined}
          />

          {matches && (
            <DuplicateMatchesPanel
              matches={matches}
              busy={busy}
              result={result && (result.intent === "matchDecision" || result.intent === "matchLink") ? (result as MatchResult) : undefined}
            />
          )}

          {l.images.length > 0 || l.floorPlans.length > 0 ? (
            <Gallery images={l.images} floorPlans={l.floorPlans} alt={title} />
          ) : (
            <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t("moderation.review.noPhotos")}</p>
          )}

          <Card title={t("moderation.review.details")}>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <Row k={t("moderation.fields.price")} v={d.price === null ? t("listing.types.exchange") : <bdi>{formatPrice(d.price, r.currency, r.currencyDecimals, locale)}</bdi>} />
              {l.rentPeriod && <Row k={t("moderation.review.rentPeriod")} v={t(`listing.per.${l.rentPeriod}`)} />}
              <Row k={t("moderation.review.photos")} v={String(l.images.length)} />
              {l.floorPlans.length > 0 && <Row k={t("moderation.review.floorPlans")} v={String(l.floorPlans.length)} />}
            </dl>
            <div className="mt-4 flex flex-col gap-4">
              {(
                [
                  ["title_ar", "moderation.review.titleAr", d.titleAr, "rtl"],
                  ["title_en", "moderation.review.titleEn", d.titleEn, "ltr"],
                  ["description_ar", "moderation.review.descriptionAr", d.descriptionAr, "rtl"],
                  ["description_en", "moderation.review.descriptionEn", d.descriptionEn, "ltr"],
                ] as const
              ).map(([key, label, text, dir]) => (
                <div key={key}>
                  <h3 className="text-sm font-semibold text-muted">{t(label)}</h3>
                  {text ? (
                    <p dir={dir} className="mt-1 whitespace-pre-line text-start">
                      <HighlightedText text={text} spans={r.contacts[key]} />
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-muted">—</p>
                  )}
                </div>
              ))}
            </div>
          </Card>

          {/* FeatureGrid brings its own card and heading. */}
          <FeatureGrid
            v={{
              propertyType: l.propertyType,
              areaSqm: d.areaSqm,
              landAreaSqm: d.landAreaSqm,
              landZoning: d.landZoning,
              apartmentStyle: d.apartmentStyle,
              bedrooms: d.bedrooms,
              bathrooms: d.bathrooms,
              floors: d.floors,
              floorNumber: d.floorNumber,
              ageYears: d.ageYears,
              furnished: d.furnished,
              features: { parking: d.parking, garden: d.garden, pool: d.pool, elevator: d.elevator },
              amenities: d.amenities,
            }}
          />

          {/* Listing intake facts (SPEC §7, phase 1): what the lister stated about ownership, price terms, payment plan and fit-out. */}
          {intakeStated(l.intake) && (
            <Card title={t("wizard.intake.reviewHeading")}>
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <IntakeSummary intake={l.intake} currency={r.currency} decimals={r.currencyDecimals} row={(k, v) => <Row k={k} v={v} />} />
              </dl>
            </Card>
          )}

          <Card title={t("moderation.review.location")}>
            <p className="mb-2 text-sm">{l.location.areaPath.map((a) => lang(a.nameAr, a.nameEn)).join(" › ") || t("moderation.review.noArea")}</p>
            <p className="mb-3 text-sm text-muted">{t("moderation.review.mapHint")}</p>
            <div className="relative h-72 overflow-hidden rounded-xl bg-surface sm:h-80">
              {mounted && l.location.point ? (
                <Suspense fallback={<p className="p-4 text-sm text-muted">{t("wizard.location.loadingMap")}</p>}>
                  <PinMap
                    center={l.location.point}
                    zoom={15}
                    point={l.location.point}
                    displayPoint={l.location.displayPoint}
                    fit={null}
                    styleUrl={styles[theme]}
                    locale={locale}
                    dir={dirFor(locale)}
                    controlLabels={controlLabels}
                    onPick={() => {}}
                    readOnly
                  />
                </Suspense>
              ) : (
                <p className="p-4 text-sm text-muted">{l.location.point ? t("wizard.location.loadingMap") : t("moderation.review.noPin")}</p>
              )}
            </div>
            {l.location.point && (
              <p className="mt-2 text-xs text-muted">
                <bdi dir="ltr">
                  {l.location.point.lat.toFixed(6)}, {l.location.point.lng.toFixed(6)}
                </bdi>
              </p>
            )}
            {r.address.length > 0 && (
              <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                {r.address.map((a) => (
                  <Row key={a.key} k={`${lang(a.labelAr, a.labelEn)} (${t(`moderation.review.visibility.${a.visibility}`)})`} v={a.value} />
                ))}
              </dl>
            )}
          </Card>

          {r.identifiers.length > 0 && <IdentifierPanel items={r.identifiers} canVerify={r.canVerify} busy={busy === "dls"} result={result as never} />}

          <Card title={t("moderation.review.history")}>
            {r.history.length === 0 ? (
              <p className="text-sm text-muted">{t("moderation.review.historyEmpty")}</p>
            ) : (
              <div className="-mx-1 overflow-x-auto">
                <table className={BO_TABLE}>
                  <thead>
                    <tr>
                      <th scope="col" className={BO_TH}>
                        {t("moderation.review.historyColumns.when")}
                      </th>
                      <th scope="col" className={BO_TH}>
                        {t("moderation.review.historyColumns.by")}
                      </th>
                      <th scope="col" className={BO_TH}>
                        {t("moderation.review.historyColumns.change")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.history.map((h, i) => (
                      <tr key={i} className={BO_ROW}>
                        <td className={boCellClasses(density, "tabular-nums text-muted")}>
                          {new Date(h.at).toLocaleString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium", timeStyle: "short" })}
                        </td>
                        <td className={boCellClasses(density, h.actor ? undefined : "text-muted")}>{h.actor ?? t("moderation.review.system")}</td>
                        <td className={boCellClasses(density, "min-w-64 whitespace-normal py-2")}>
                          <HistoryText entry={h} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <aside className="flex flex-col gap-5">
          <Card title={t("moderation.review.people")}>
            <dl className="flex flex-col gap-2 text-sm">
              <Row k={t("moderation.review.submitter")} v={`${r.submitter.name} (${t(`moderation.roles.${r.submitter.role}`)})`} />
              {r.submitter.company && <Row k={t("moderation.review.company")} v={r.submitter.company} />}
              <Row k={t("moderation.review.assignee")} v={r.assignee?.name ?? t("moderation.queue.unassigned")} />
            </dl>
            {r.hasPhone && (
              <Form method="post" className="mt-3">
                <input type="hidden" name="intent" value="phone" />
                {phone ? (
                  <p className="text-sm">
                    {t("moderation.review.phone")}:{" "}
                    <bdi dir="ltr" className="font-semibold">
                      {phone.phone ?? "—"}
                    </bdi>
                  </p>
                ) : (
                  <Button type="submit" variant="secondary" size="sm" loading={busy === "phone"}>
                    {t("moderation.review.showPhone")}
                  </Button>
                )}
                <p className="mt-1 text-xs text-muted">{t("moderation.review.phoneAudited")}</p>
              </Form>
            )}
          </Card>

          {r.canCorrectType && (r.needsTypeReview || res("type")) && (
            <TypeCorrection
              current={l.propertyType}
              zoning={l.details.landZoning}
              busy={busy === "type"}
              error={res("type") && !res("type")!.ok ? (res("type")!.error ?? Object.values(res("type")!.fields ?? {})[0] ?? "invalid_input") : undefined}
            />
          )}

          {proposals && <PriceProposalPanel proposals={proposals} busy={busy === "propose"} result={result as never} />}

          {!r.blocked && !decided && <Decisions review={r} busy={busy} result={result} />}

          {role === "super_admin" && r.assignees && ["pending", "returned", "published", "reserved"].includes(r.status) && (
            <Card title={t("moderation.actions.reassign")}>
              <Form method="post" className="flex flex-col gap-3" noValidate>
                <input type="hidden" name="intent" value="reassign" />
                {res("reassign") && !res("reassign")!.ok && <Notice tone="error">{backofficeErrorText(t, res("reassign")!.error ?? "invalid_input")}</Notice>}
                <SelectField label={t("moderation.actions.reassignTo")} name="supervisorId" defaultValue={r.assignee?.id ?? ""}>
                  <option value="">{t("moderation.actions.queueOption")}</option>
                  {r.assignees.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {lang(s.titleAr ?? "", s.titleEn ?? "") ? ` — ${lang(s.titleAr ?? "", s.titleEn ?? "")}` : ""}
                    </option>
                  ))}
                </SelectField>
                <TextAreaField label={t("moderation.actions.reason")} name="reason" required maxLength={500} error={backofficeErrorText(t, res("reassign")?.fields?.reason)} />
                <PrimaryButton busy={busy === "reassign"}>{t("moderation.actions.reassignSubmit")}</PrimaryButton>
              </Form>
            </Card>
          )}
        </aside>
      </div>
    </article>
  );
}

type Review = ReturnType<typeof useLoaderData<typeof loader>>["review"];

/** Correct or confirm the property type and land zoning of a listing migrated to the taxonomy (SPEC §4.1). Audited. */
function TypeCorrection({ current, zoning, busy, error }: { current: PropertyType; zoning: string | null; busy: boolean; error?: string }) {
  const t = useT();
  const [type, setType] = useState<PropertyType>(current);
  return (
    <Card title={t("moderation.typeReview.title")}>
      <Form method="post" className="flex flex-col gap-3" noValidate>
        <input type="hidden" name="intent" value="type" />
        {error && <Notice tone="error">{backofficeErrorText(t, error)}</Notice>}
        <SelectField label={t("wizard.type.propertyType")} name="propertyType" value={type} onChange={(e) => setType(e.target.value as PropertyType)}>
          {PROPERTY_GROUPS.map((g) => (
            <optgroup key={g} label={t(`propertyGroups.${g}`)}>
              {typesInGroup(g).map((p) => (
                <option key={p} value={p}>
                  {t(`propertyTypes.${p}`)}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectField>
        {type === "land" && (
          <SelectField label={t("wizard.details.landZoning")} name="landZoning" defaultValue={zoning ?? ""} required>
            <option value="">{t("wizard.details.notSet")}</option>
            {LAND_ZONINGS.map((z) => (
              <option key={z} value={z}>
                {t(`landZoning.${z}`)}
              </option>
            ))}
          </SelectField>
        )}
        <PrimaryButton busy={busy}>{t("moderation.typeReview.save")}</PrimaryButton>
      </Form>
    </Card>
  );
}

/** Approve / return for changes / reject (SPEC §4.2). Reasons are shown to the lister; notes stay with staff. */
function Decisions({ review: r, busy, result }: { review: Review; busy: unknown; result: ActionResult | undefined }) {
  const t = useT();
  const [mode, setMode] = useState<"approve" | "return" | "reject">("approve");
  const err = (intent: string) => (result && result.intent === intent && !result.ok ? (result as { error?: string; fields?: Record<string, string> }) : undefined);
  const hasContacts = Object.keys(r.contacts).length > 0;
  const locale = useLocale();
  const openFlag = (type: string) => r.riskFlags.open.some((f) => f.type === type);
  const danger = r.riskFlags.open.filter((f) => f.level === "danger");
  const tabs = [
    ["approve", t("moderation.actions.approve")],
    ["return", t("moderation.actions.return")],
    ["reject", t("moderation.actions.reject")],
  ] as const;

  return (
    <Card title={t("moderation.actions.heading")}>
      <div role="tablist" aria-label={t("moderation.actions.heading")} className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([key, label]) => (
          <Chip key={key} role="tab" selected={mode === key} aria-selected={mode === key} aria-pressed={undefined} onClick={() => setMode(key)}>
            {label}
          </Chip>
        ))}
      </div>

      {mode === "approve" && (
        <Form method="post" className="flex flex-col gap-3">
          <input type="hidden" name="intent" value="approve" />
          {err("approve") && <Notice tone="error">{backofficeErrorText(t, err("approve")!.error ?? "invalid_input")}</Notice>}
          <p className="text-sm text-muted">{t("moderation.actions.approveHint")}</p>
          {openFlag("location_review") && <Confirm name="confirmLocation" label={t("moderation.actions.confirmLocation")} />}
          {hasContacts && <Confirm name="confirmContactDetails" label={t("moderation.actions.confirmContactDetails")} />}
          {openFlag("licence_grace") && <Confirm name="confirmLicenseRenewal" label={t("agents.license.confirmRenewal")} />}
          {danger.length > 0 && (
            <div className="flex flex-col gap-2 rounded-xl border border-error/40 bg-error/10 p-3">
              <Confirm name="confirmDanger" label={t("risk.confirmDanger", { flags: joinList(danger.map((f) => t(`risk.types.${f.type}`)), locale) })} />
              <TextAreaField
                label={t("risk.dangerNote")}
                name="dangerNote"
                rows={2}
                maxLength={1000}
                hint={t("moderation.actions.noteHint")}
                error={err("approve")?.error === "danger_note_required" ? t("backoffice.errors.danger_note_required") : undefined}
              />
            </div>
          )}
          <TextAreaField label={t("moderation.actions.note")} name="note" maxLength={1000} hint={t("moderation.actions.noteHint")} />
          <PrimaryButton busy={busy === "approve"}>{t("moderation.actions.approveSubmit")}</PrimaryButton>
        </Form>
      )}

      {mode === "return" && (
        <Form method="post" className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="return" />
          {err("return")?.error && <Notice tone="error">{backofficeErrorText(t, err("return")!.error)}</Notice>}
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">{t("moderation.actions.fieldsLegend")}</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {RETURN_FIELD_KEYS.map((f) => (
                <label key={f} htmlFor={`return-field-${f}`} className="flex items-center gap-2 text-sm">
                  <input id={`return-field-${f}`} type="checkbox" name="fields" value={f} className="accent-primary" />
                  {t(`moderation.fields.${f}`)}
                </label>
              ))}
            </div>
            {err("return")?.fields?.fields && <p className="text-sm text-error-text">{t("backoffice.errors.fields_required")}</p>}
          </fieldset>
          <TextAreaField
            label={t("moderation.actions.reasonToLister")}
            name="reason"
            required
            rows={3}
            maxLength={1000}
            hint={t("moderation.actions.reasonHint")}
            error={err("return")?.fields?.reason ? t("moderation.actions.reasonRequired") : undefined}
          />
          <TextAreaField label={t("moderation.actions.note")} name="note" maxLength={1000} hint={t("moderation.actions.noteHint")} />
          <PrimaryButton busy={busy === "return"}>{t("moderation.actions.returnSubmit")}</PrimaryButton>
        </Form>
      )}

      {mode === "reject" && (
        <Form method="post" className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="reject" />
          {err("reject")?.error && <Notice tone="error">{backofficeErrorText(t, err("reject")!.error)}</Notice>}
          <p className="text-sm text-muted">{t("moderation.actions.rejectHint")}</p>
          <TextAreaField
            label={t("moderation.actions.reasonToLister")}
            name="reason"
            required
            rows={3}
            maxLength={1000}
            hint={t("moderation.actions.reasonHint")}
            error={err("reject")?.fields?.reason ? t("moderation.actions.reasonRequired") : undefined}
          />
          <TextAreaField label={t("moderation.actions.note")} name="note" maxLength={1000} hint={t("moderation.actions.noteHint")} />
          <PrimaryButton busy={busy === "reject"} tone="danger">
            {t("moderation.actions.rejectSubmit")}
          </PrimaryButton>
        </Form>
      )}
    </Card>
  );
}

function Confirm({ name, label }: { name: string; label: string }) {
  return (
    <label htmlFor={`confirm-${name}`} className="flex items-start gap-2 text-sm">
      <input id={`confirm-${name}`} type="checkbox" name={name} className="mt-1 accent-primary" />
      <span>{label}</span>
    </label>
  );
}

function HistoryText({ entry: h }: { entry: Review["history"][number] }) {
  const t = useT();
  const locale = useLocale();
  switch (h.kind) {
    case "status":
      return (
        <>
          {t("moderation.history.status", { from: h.from ? t(`moderation.statuses.${h.from}`) : "—", to: t(`moderation.statuses.${h.to}`) })}
          {h.reason && (
            <span className="block text-muted">
              {t("moderation.history.reason")} <bdi>{h.reason}</bdi>
            </span>
          )}
        </>
      );
    case "returned_fields":
      return (
        <>
          {h.fields && h.fields.length > 0 && t("moderation.history.fields", { fields: joinList(h.fields.map((f) => t(`moderation.fields.${f}`)), locale) })}
          {h.note && (
            <span className="block text-muted">
              {t("moderation.history.note")} <bdi>{h.note}</bdi>
            </span>
          )}
        </>
      );
    case "contact_details":
      return <>{t("moderation.history.contactDetails")}</>;
    case "assignment":
      return (
        <>
          {t(`moderation.history.assignment.${h.action}`, { from: h.assigneeFrom ?? t("moderation.queue.unassigned"), to: h.assigneeTo ?? t("moderation.queue.unassigned") })}
          {h.reason && !["submitted", "resubmitted", "lister_choice"].includes(h.reason) && (
            <span className="block text-muted">
              {t("moderation.history.reason")} <bdi>{h.reason}</bdi>
            </span>
          )}
        </>
      );
  }
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 sm:block sm:border-0">
      <dt className="text-muted">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}
