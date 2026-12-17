import type { ReactNode } from "react";
import { useT } from "~/kernel";

/** The approved hero photograph (docs/design/2026-12-redesign/README.md, warm direction), served from /public: Jordan's, and the default. */
export const HERO_IMAGE = "/images/hero-aqarest.webp";

/**
 * Each market's own hero (same 1621 × 608 frame as the default), by country code. A country without one uses
 * `HERO_IMAGE`. Static files in code for now: there is no admin image upload yet; when the country settings get
 * one (SPEC §0.1), this becomes the fallback.
 */
const COUNTRY_HERO: Record<string, string> = {
  KW: "/images/hero-kw.webp",
  EG: "/images/hero-eg.webp",
  DE: "/images/hero-de.webp",
};

/** The hero photograph of a country ("KW" or "kw"); Jordan and any other country get the default. */
export function heroImageFor(countryCode: string): string {
  return COUNTRY_HERO[countryCode.toUpperCase()] ?? HERO_IMAGE;
}

/**
 * The discovery hero (the warm redesign). From md: the photograph fills the width (cover, no blurred fill) under a
 * scrim from the text side, 320–350 px tall on tablets and 330–390 px on desktops, with the search and the discovery
 * bar on it. Below md there is no photograph: the heading, search and filters sit on the page background.
 * The eyebrow, the sentence and the photograph follow the selected country (the header's country switch changes it).
 * On short screens (`short`: 960 px tall or less) the hero is compact (13 rem, no sentence, a smaller heading), so the
 * map and the results list fill the first screen (UX review, 2026-12).
 */
export function DiscoveryHero({ countryCode, countryName, search, filters }: { countryCode: string; countryName: string; search: ReactNode; filters: ReactNode }) {
  const t = useT();
  return (
    <section aria-labelledby="discover-title" className="relative isolate md:flex md:h-[clamp(20rem,38vw,21.875rem)] md:flex-col md:justify-between lg:h-[clamp(20.625rem,29vw,24.375rem)] short:md:h-52">
      {/* The photograph and its scrim are clipped to the rounded box; the search suggestions are not. */}
      <div aria-hidden="true" className="absolute inset-0 -z-10 overflow-hidden rounded-aq-xl bg-hero max-md:hidden">
        <img key={countryCode} src={heroImageFor(countryCode)} alt="" width={1621} height={608} fetchPriority="high" decoding="async" className="size-full object-cover object-[center_52%]" />
        <div className="aq-hero-scrim absolute inset-0" />
      </div>

      <div className="flex max-w-2xl flex-col md:px-10 md:pt-8 lg:px-14 short:md:pt-5">
        <p className="flex items-center gap-2 text-sm font-medium text-primary-text md:text-on-hero/90">
          <span aria-hidden="true" className="size-2 rounded-full bg-clay" />
          {t("discover.eyebrow", { country: countryName })}
        </p>
        <h1 id="discover-title" className="mt-2 text-3xl leading-tight font-semibold text-foreground md:text-on-hero lg:text-4xl short:md:mt-1 short:md:text-2xl">
          {t("discover.title")}
        </h1>
        <p className="mt-2 text-sm text-muted md:text-on-hero/90 short:md:hidden">{t("discover.lead", { country: countryName })}</p>
        <div className="mt-4 flex w-full max-w-lg items-center gap-2 md:mt-5 short:md:mt-3">{search}</div>
      </div>

      <div className="mt-4 md:mx-10 md:mt-0 md:mb-4 short:md:mb-3 md:w-fit md:max-w-[calc(100%-5rem)] md:rounded-aq-md md:border md:border-on-hero/70 md:p-1.5 lg:mx-14 lg:max-w-[calc(100%-7rem)]">{filters}</div>
    </section>
  );
}
