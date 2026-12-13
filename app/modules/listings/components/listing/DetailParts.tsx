import { ArrowUpDown, Bath, BedDouble, Building2, CalendarClock, ChevronRight, LandPlot, Layers, Map as MapIcon, Maximize2, Receipt, ScrollText, Sofa, type LucideIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router";
import { Button, buttonClasses, useAuth } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import type { AmenityTag, Furnished } from "~/kernel/shared";
import type { PropertyType } from "~/modules/listings/propertyTypes";
import { hasField, typeConfig, type ApartmentStyle, type DetailField, type LandZoning } from "~/modules/listings/propertyTypes";
import { formatPhone, telHref, whatsappChatHref, whatsappShareHref } from "~/kernel/shared";
import { useStaging } from "~/kernel";
import { DEFAULT_COUNTRY } from "~/kernel/shared";
import type { BBox } from "~/kernel/shared";
import { dirFor } from "~/kernel/shared";
import { formatNumber, formatPrice } from "~/kernel";

const DetailMap = lazy(() => import("./DetailMap"));
const noSubscribe = () => () => {};

const card = "rounded-2xl border border-border bg-surface p-4";
/** A section of the listing page's main column (UI-3, the design's cards): card fill, radius 16, 20–24 px padding. */
export const pageCard = "rounded-aq-lg border border-border bg-card p-5 md:p-6";

/**
 * The map on one area (SPEC §10 "area links", §5.2): the `area=` filter with the view fitted to the area's box, so
 * the map opens on it with its outline and only its listings. From milestone 13 the area page (§6.1) takes over.
 */
export function areaMapHref(locale: string, area: { id: number; bbox: BBox }): string {
  const b = area.bbox;
  const lng = (b[0] + b[2]) / 2;
  const lat = (b[1] + b[3]) / 2;
  const span = Math.max(b[2] - b[0], b[3] - b[1], 0.005);
  const z = Math.max(6, Math.min(15, Math.log2(360 / span)));
  return `/${locale}/${DEFAULT_COUNTRY}/map?area=${area.id}&lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}&z=${z.toFixed(1)}`;
}

/** Consecutive parts with the same name (Amman governorate › Amman city) show once: the deeper one. */
export function distinctAreaPath<T extends { name: string }>(path: T[]): T[] {
  return path.filter((a, i) => i === path.length - 1 || a.name !== path[i + 1]!.name);
}

/** Breadcrumb from the area hierarchy (SPEC §10); each step opens the map on that area (`area=`). */
export function AreaBreadcrumb({ path }: { path: Array<{ id: number; name: string; bbox: BBox }> }) {
  const t = useT();
  const locale = useLocale();
  return (
    <nav aria-label={t("detail.breadcrumb")}>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
        <li>
          <Link to={`/${locale}/${DEFAULT_COUNTRY}/map`} className="hover:text-primary-text hover:underline">
            {t(`countries.${DEFAULT_COUNTRY}`)}
          </Link>
        </li>
        {distinctAreaPath(path).map((a, i, all) => (
          <li key={a.id} className="flex items-center gap-1.5">
            <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" strokeWidth={1.75} />
            <Link
              to={areaMapHref(locale, a)}
              aria-current={i === all.length - 1 ? "page" : undefined}
              className={`hover:text-primary-text hover:underline ${i === all.length - 1 ? "font-semibold text-foreground" : ""}`}
            >
              {a.name}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export const TENURE_KINDS = ["freehold", "leasehold", "usufruct", "other"] as const;
export type TenureKind = (typeof TENURE_KINDS)[number];

export interface FeatureValues {
  propertyType: PropertyType;
  areaSqm: number | null;
  landAreaSqm: number | null;
  landZoning: LandZoning | null;
  apartmentStyle: ApartmentStyle | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floors: number | null;
  floorNumber: number | null;
  ageYears: number | null;
  furnished: Furnished | null;
  features: { parking: boolean; garden: boolean; pool: boolean; elevator: boolean };
  amenities: AmenityTag[];
  /**
   * The tenure and service-charge slot (SPEC §4.1, §10): designed in UI-3, the fields themselves come with 7g.
   * Until then the listing page passes neither, so the grid shows nothing for them.
   */
  tenure?: { kind: TenureKind; yearsRemaining: number | null } | null;
  serviceCharge?: { amount: number; period: "monthly" | "yearly"; currency: string; decimals: number } | null;
}

interface FeatureRow {
  icon: LucideIcon;
  label: string;
  value: string;
}

/** Features grid + amenity chips (SPEC §10): only the fields the property type has (SPEC §4.1), each a tile with its icon. */
export function FeatureGrid({ v, description }: { v: FeatureValues; description?: string | null }) {
  const t = useT();
  const locale = useLocale();
  const has = (f: DetailField) => hasField(v.propertyType, f);
  const rows: FeatureRow[] = [];
  const add = (icon: LucideIcon, label: string, value: string) => rows.push({ icon, label, value });
  const sqm = (n: number) => t("listing.sqm", { area: formatNumber(n, locale) });
  if (v.areaSqm !== null) add(Maximize2, t(v.propertyType === "land" ? "wizard.details.landArea" : "detail.features.area"), sqm(v.areaSqm));
  if (v.landAreaSqm !== null && typeConfig(v.propertyType).ownPlot) add(LandPlot, t("wizard.details.landArea"), sqm(v.landAreaSqm));
  if (v.landZoning && v.propertyType === "land") add(MapIcon, t("wizard.details.landZoning"), t(`landZoning.${v.landZoning}`));
  if (v.apartmentStyle && v.propertyType === "apartment") add(Building2, t("wizard.details.apartmentStyle"), t(`apartmentStyles.${v.apartmentStyle}`));
  if (has("bedrooms") && v.bedrooms !== null) add(BedDouble, t("detail.features.bedrooms"), formatNumber(v.bedrooms, locale));
  if (has("bathrooms") && v.bathrooms !== null) add(Bath, t("detail.features.bathrooms"), formatNumber(v.bathrooms, locale));
  if (has("floors") && v.floors !== null) add(Layers, t("detail.features.floors"), formatNumber(v.floors, locale));
  if (has("floorNumber") && v.floorNumber !== null) add(ArrowUpDown, t("detail.features.floorNumber"), v.floorNumber === 0 ? t("detail.features.groundFloor") : formatNumber(v.floorNumber, locale));
  if (has("ageYears") && v.ageYears !== null) add(CalendarClock, t("detail.features.age"), v.ageYears === 0 ? t("detail.features.new") : t("detail.features.years", { count: v.ageYears }));
  if (has("furnished") && v.furnished) add(Sofa, t("detail.features.furnished"), t(`detail.furnished.${v.furnished}`));
  if (v.tenure) {
    const years = v.tenure.yearsRemaining !== null && v.tenure.kind !== "freehold" ? ` · ${t("detail.features.yearsLeft", { count: v.tenure.yearsRemaining })}` : "";
    add(ScrollText, t("detail.features.tenure"), `${t(`detail.tenure.${v.tenure.kind}`)}${years}`);
  }
  if (v.serviceCharge) {
    const c = v.serviceCharge;
    add(Receipt, t("detail.features.serviceCharge"), `${formatPrice(c.amount, c.currency, c.decimals, locale)} ${t(`detail.serviceChargePer.${c.period}`)}`);
  }
  const chips = [
    ...(["parking", "garden", "pool", "elevator"] as const).filter((k) => has(k) && v.features[k]).map((k) => t(`filters.amen.${k}`)),
    ...v.amenities.map((a) => t(`listing.amenityTags.${a}`)),
  ];
  return (
    <section aria-labelledby="features-title" className={`${pageCard} flex flex-col gap-4`}>
      <h2 id="features-title" className="text-xl font-semibold">
        {t("detail.features.title")}
      </h2>
      {rows.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center gap-3 rounded-aq-lg border border-border bg-surface p-3">
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-aq-md border border-border bg-card text-primary-text">
                <r.icon className="size-5" strokeWidth={1.75} />
              </span>
              {/* The label comes first for screen readers; the value is shown above it. */}
              <span className="flex min-w-0 flex-col-reverse">
                <span className="text-xs text-muted">{r.label}</span>
                <bdi className="text-[17px] font-semibold leading-snug">{r.value}</bdi>
              </span>
            </li>
          ))}
        </ul>
      )}
      {chips.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t("detail.features.amenities")}>
          {chips.map((c) => (
            <li key={c} className="rounded-full border border-border px-3 py-1 text-sm">
              {c}
            </li>
          ))}
        </ul>
      )}
      {description && (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <h3 className="text-[17px] font-semibold">{t("detail.description")}</h3>
          <p className="max-w-[68ch] whitespace-pre-line leading-relaxed">{description}</p>
        </div>
      )}
    </section>
  );
}

/** Proxy number with Call and WhatsApp (SPEC §8). `sticky`: the mobile bar at the bottom. */
export function ContactBox({ phone, whatsapp, message, sticky }: { phone: string; whatsapp: boolean; message: string; sticky?: boolean }) {
  const t = useT();
  const staging = useStaging();
  const button = (variant: "primary" | "success") => buttonClasses({ variant, size: "md", className: "flex-1" });
  const disabledButton = buttonClasses({ variant: "secondary", size: "md", className: "flex-1 cursor-not-allowed opacity-60 hover:bg-card" });
  // Staging: demo numbers only, and no call or WhatsApp at all (docs/deploy/staging.md).
  const actions = staging ? (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        <span aria-disabled="true" className={disabledButton}>
          <PhoneIcon />
          {t("detail.contact.call")}
        </span>
        {whatsapp && (
          <span aria-disabled="true" className={disabledButton}>
            <ChatIcon />
            {t("detail.contact.whatsapp")}
          </span>
        )}
      </div>
      <p className="text-center text-xs text-muted">{t("staging.callsDisabled")}</p>
    </div>
  ) : (
    <div className="flex gap-2">
      <a href={telHref(phone)} className={button("primary")}>
        <PhoneIcon />
        {t("detail.contact.call")}
      </a>
      {whatsapp && (
        <a href={whatsappChatHref(phone, message)} target="_blank" rel="noopener noreferrer" className={button("success")}>
          <ChatIcon />
          {t("detail.contact.whatsapp")}
        </a>
      )}
    </div>
  );
  if (sticky) {
    return <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 p-3 backdrop-blur lg:hidden">{actions}</div>;
  }
  return (
    <section aria-labelledby="contact-title" className={card}>
      <h2 id="contact-title" className="text-sm text-muted">
        {t("detail.contact.title")}
      </h2>
      <p className="my-2 text-xl font-bold" dir="ltr">
        {formatPhone(phone)}
      </p>
      {actions}
      <p className="mt-3 text-xs text-muted">{t("detail.contact.proxyNote")}</p>
    </section>
  );
}

/** Favourite toggle (PUT/DELETE /api/v1/listings/:id/save). Guests go to login and come back. */
export function FavoriteButton({ listingId, initial }: { listingId: number; initial: boolean }) {
  const t = useT();
  const locale = useLocale();
  const user = useAuth();
  const location = useLocation();
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const className = buttonClasses({ variant: "secondary", size: "sm" });

  if (!user) {
    return (
      <Link to={`/${locale}/login?next=${encodeURIComponent(location.pathname)}`} className={className}>
        <HeartIcon filled={false} />
        {t("detail.save")}
      </Link>
    );
  }
  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/v1/listings/${listingId}/save`, { method: saved ? "DELETE" : "PUT" });
      if (!res.ok) throw new Error(String(res.status));
      setSaved(((await res.json()) as { saved: boolean }).saved);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <Button variant="secondary" size="sm" onClick={toggle} disabled={busy} aria-pressed={saved}>
        <HeartIcon filled={saved} />
        {saved ? t("detail.saved") : t("detail.save")}
      </Button>
      <span role="status" aria-live="polite" className="text-xs text-error-text">
        {failed ? t("detail.saveError") : ""}
      </span>
    </div>
  );
}

/** Share: native share sheet where available, copy link, WhatsApp. */
export function ShareButtons({ url, title }: { url: string; title: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  // false on the server and during hydration; the real value afterwards.
  const canShare = useSyncExternalStore(
    noSubscribe,
    () => "share" in navigator,
    () => false,
  );
  const className = buttonClasses({ variant: "secondary", size: "sm" });
  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {canShare && (
        <Button variant="secondary" size="sm" onClick={() => navigator.share({ title, url }).catch(() => {})}>
          {t("detail.share.share")}
        </Button>
      )}
      <Button variant="secondary" size="sm" onClick={copy}>
        {copied ? t("detail.share.copied") : t("detail.share.copy")}
      </Button>
      <a className={className} href={whatsappShareHref(`${title}\n${url}`)} target="_blank" rel="noopener noreferrer">
        {t("detail.share.whatsapp")}
      </a>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? t("detail.share.copied") : ""}
      </span>
    </div>
  );
}

/** Owner/agent card (SPEC §10): name, initials avatar, member since, company + verified — never a phone or email. */
export function OwnerCard({
  owner,
}: {
  owner: { name: string; role: string; memberSince: string; company: { name: string; logoUrl: string | null; verified: boolean } | null };
}) {
  const t = useT();
  const locale = useLocale();
  const since = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { month: "long", year: "numeric" }).format(
    new Date(owner.memberSince),
  );
  const initials = owner.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("");
  return (
    <section aria-labelledby="owner-title" className={`${card} flex items-center gap-3`}>
      <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-card text-lg font-bold text-primary-text">
        {initials}
      </span>
      <div className="min-w-0">
        <h2 id="owner-title" className="truncate font-semibold">
          {owner.name}
        </h2>
        <p className="text-xs text-muted">
          {t(owner.role === "agent" ? "detail.owner.agent" : "detail.owner.owner")} · {t("detail.owner.memberSince", { date: since })}
        </p>
        {owner.company && (
          <p className="mt-1 flex items-center gap-1.5 text-sm">
            {owner.company.logoUrl && <img src={owner.company.logoUrl} alt="" className="size-5 rounded object-cover" />}
            <span className="truncate">{owner.company.name}</span>
            {owner.company.verified && (
              <span className="rounded-full bg-success px-2 py-0.5 text-[11px] font-semibold text-on-primary">{t("detail.owner.verified")}</span>
            )}
          </p>
        )}
      </div>
    </section>
  );
}

/** The location map, loaded only when scrolled near (MapLibre is large). */
export function LazyDetailMap({
  lng,
  lat,
  styleUrl,
}: {
  lng: number;
  lat: number;
  styleUrl: string;
}) {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setShow(true);
        io.disconnect();
      }
    }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // Stable object: DetailMap rebuilds the map when its props change.
  const controlLabels = useMemo(
    () => ({
      "NavigationControl.ZoomIn": t("map.controls.zoomIn"),
      "NavigationControl.ZoomOut": t("map.controls.zoomOut"),
      "AttributionControl.ToggleAttribution": t("map.controls.attribution"),
      "Map.Title": t("detail.location.mapLabel"),
    }),
    [t],
  );
  return (
    <div ref={ref} className="relative h-72 overflow-hidden rounded-2xl bg-card">
      {show ? (
        <Suspense fallback={<p className="p-4 text-sm text-muted">{t("map.loadingMap")}</p>}>
          <DetailMap lng={lng} lat={lat} styleUrl={styleUrl} locale={locale} dir={dirFor(locale)} controlLabels={controlLabels} />
        </Suspense>
      ) : (
        <p className="p-4 text-sm text-muted">{t("map.loadingMap")}</p>
      )}
    </div>
  );
}

function PhoneIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.4 8.4 0 0 1-12.5 7.4L3 21l2.1-5.5A8.4 8.4 0 1 1 21 11.5z" />
    </svg>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`size-5 ${filled ? "fill-error-text text-error-text" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z" />
    </svg>
  );
}
