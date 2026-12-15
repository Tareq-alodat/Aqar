import { useState } from "react";
import { useT } from "~/kernel";
import { FeatureGrid, pageCard } from "~/modules/listings/components/listing/DetailParts";
import { PriceIndicator } from "~/modules/listings/components/listing/PriceIndicator";
import type { PriceIndicatorData } from "~/modules/listings/components/listing/priceIndicator";
import { VisitedBadge, VisitedSection, type ListingVisit } from "~/modules/listings/components/listing/Visited";
import { WatchButton } from "~/modules/listings/components/listing/WatchButton";

/**
 * `/:lang/dev/listing-ui` — the UI-3 listing-page parts whose data comes with later milestones (SPEC §14.10): the
 * price indicator in every classification and confidence (12b), the visit badge and section (9), "Watch listing"
 * (8) and the tenure / service-charge slot (7g), with sample values. On the real listing page they stay hidden by
 * `NOT_YET` or show nothing until their data exists. Development only: registered by `app/routes.ts` outside
 * production builds; `npm run check:client` fails if it is in the production build. The parts' texts are the real
 * i18n strings; the section captions are not user-facing.
 */
export function meta() {
  return [{ title: "Listing parts | Aqarest" }, { name: "robots", content: "noindex" }];
}

const updatedAt = "2026-12-01T00:00:00Z";
const ASKING = 119_000;
const SAMPLES: Array<{ caption: string; data: PriceIndicatorData; asking?: number }> = [
  { caption: "within · high", data: { confidence: "high", range: { low: 104_000, high: 131_000 }, classification: "within", basis: { kind: "asking", count: 38, updatedAt } } },
  { caption: "below · medium", asking: 92_000, data: { confidence: "medium", range: { low: 101_000, high: 137_000 }, classification: "below", basis: { kind: "asking", count: 11, updatedAt } } },
  { caption: "above · high, completed deals", asking: 152_000, data: { confidence: "high", range: { low: 104_000, high: 131_000 }, classification: "above", basis: { kind: "deals", count: 7, updatedAt } } },
  { caption: "low confidence: the range only, no classification", data: { confidence: "low", range: { low: 89_000, high: 149_000 }, classification: null, basis: { kind: "asking", count: 4, updatedAt } } },
  { caption: "insufficient data: no number", data: { confidence: "insufficient", range: null, classification: null, basis: { kind: "asking", count: 1, updatedAt } } },
];
const VISIT: ListingVisit = { visitedAt: "2026-12-02", checks: ["location", "photos", "specs"] };

export default function DevListingUi() {
  const t = useT();
  const [watching, setWatching] = useState(false);
  return (
    <div data-dev-listing-ui className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 md:px-6">
      <h1 className="text-2xl font-bold">UI-3 listing parts</h1>

      <h2 className="text-sm font-semibold text-muted">Price indicator (icon + text + 3-bar confidence; the marker slides in once)</h2>
      {SAMPLES.map((s) => (
        <section key={s.caption} className={`${pageCard} flex flex-col gap-2`}>
          <p className="text-xs text-muted">{s.caption}</p>
          <PriceIndicator data={s.data} asking={s.asking ?? ASKING} currency="JOD" decimals={3} />
        </section>
      ))}

      <h2 className="text-sm font-semibold text-muted">Visited badge and section</h2>
      <div className="flex flex-wrap items-center gap-2">
        <VisitedBadge visit={VISIT} />
      </div>
      <VisitedSection visit={VISIT} />

      <h2 className="text-sm font-semibold text-muted">Watch listing</h2>
      <div className="flex flex-wrap gap-2">
        <WatchButton watching={watching} onToggle={() => setWatching((w) => !w)} />
        <WatchButton watching onToggle={() => {}} />
      </div>
      <p className="text-xs text-muted">{t("detail.watch.hint")}</p>

      <h2 className="text-sm font-semibold text-muted">Features grid with the tenure and service-charge slot</h2>
      <FeatureGrid
        v={{
          propertyType: "apartment",
          areaSqm: 110,
          landAreaSqm: null,
          landZoning: null,
          apartmentStyle: null,
          bedrooms: 3,
          bathrooms: 2,
          floors: null,
          floorNumber: 2,
          ageYears: 5,
          furnished: "no",
          features: { parking: true, garden: false, pool: false, elevator: true },
          amenities: [],
          tenure: { kind: "leasehold", yearsRemaining: 87 },
          serviceCharge: { amount: 360, period: "yearly", currency: "JOD", decimals: 3 },
        }}
      />
    </div>
  );
}
