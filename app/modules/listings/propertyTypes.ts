import { LISTING_TYPES, RENT_PERIODS, type ListingType, type RentPeriod } from "~/kernel/shared";
/**
 * Property taxonomy (SPEC §4.1): group → type, for the Jordanian market. One config shared by
 * client and server; the database checks only the value lists (`properties.property_type`,
 * `land_zoning`, `apartment_style`, `rent_period`), and the rules below are enforced by the
 * services (submission, search) and used by the UI (wizard, filters, cards). Labels are in i18n
 * `propertyTypes.*`, `propertyGroups.*`, `landZoning.*` and `apartmentStyles.*`.
 *
 * Not a property listing: selling a business (goodwill / key money, e.g. "salon for sale") is
 * not accepted for now (SPEC §4.1).
 */

export const PROPERTY_GROUPS = ["residential", "leisure", "commercial", "industrial", "land"] as const;
export type PropertyGroup = (typeof PROPERTY_GROUPS)[number];

/** In display order within each group. */
export const PROPERTY_TYPES = [
  // Residential
  "apartment",
  "villa",
  "house",
  "townhouse",
  "residential_building",
  "hotel_apartment",
  "room",
  // Leisure / agricultural
  "chalet",
  "farm",
  // Commercial
  "shop",
  "office",
  "clinic",
  "showroom",
  "warehouse",
  "commercial_building",
  "mixed_use_building",
  "hotel",
  // Industrial
  "factory",
  // Land
  "land",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

/** Land zoning (required for land at submission). Residential A–D as in Jordan's zoning. */
export const LAND_ZONINGS = ["residential_a", "residential_b", "residential_c", "residential_d", "commercial", "agricultural", "industrial", "other"] as const;
export type LandZoning = (typeof LAND_ZONINGS)[number];

/** Apartment attributes, not types: studio, duplex, roof (penthouse). Optional; null = a standard apartment. */
export const APARTMENT_STYLES = ["studio", "duplex", "roof"] as const;
export type ApartmentStyle = (typeof APARTMENT_STYLES)[number];

/** Listing types and rent periods are kernel enums (pins, price formatting, DB checks): re-exported here with the taxonomy. */
export { LISTING_TYPES, RENT_PERIODS, type ListingType, type RentPeriod };
export const SHORT_TERM_RENT_PERIODS = ["daily", "weekly"] as const satisfies readonly RentPeriod[];

/** Detail fields a type may have (besides price, area, title and description, which every type has). */
export const DETAIL_FIELDS = [
  "bedrooms",
  "bathrooms",
  "floors",
  "floorNumber",
  "ageYears",
  "furnished",
  "parking",
  "garden",
  "pool",
  "elevator",
  "amenities",
] as const;
export type DetailField = (typeof DETAIL_FIELDS)[number];

export interface PropertyTypeConfig {
  group: PropertyGroup;
  /** Listing types offered for this type. */
  listingTypes: readonly ListingType[];
  /** Short-term rent (daily/weekly): always, only when furnished (yes/partial), or never. */
  shortTermRent: "always" | "furnished" | "never";
  /** Detail fields shown and accepted for this type. */
  fields: readonly DetailField[];
  /** Built on its own plot: has the optional "land area (m²)" (and the DLS area check uses it). */
  ownPlot: boolean;
  /** A unit inside a building: the DLS parcel identifier takes an apartment/unit number. */
  unit: boolean;
  /** At least one photo to submit (SPEC §4.4: not for land). */
  photosRequired: boolean;
  /** English URL slug (plural) for the SEO pages (SPEC §6, milestone 13). */
  slug: string;
  /**
   * Words that mean this type in a text search ("شقة", "villas"…): the query word becomes a type
   * filter (SPEC §5.6). Compared after `normalizeTypeWord`.
   */
  words: readonly string[];
}

const HOME: readonly DetailField[] = ["bedrooms", "bathrooms", "floors", "ageYears", "furnished", "parking", "garden", "pool", "elevator", "amenities"];
const BUILDING: readonly DetailField[] = ["floors", "ageYears", "parking", "elevator", "amenities"];
const ALL: readonly ListingType[] = LISTING_TYPES;

export const PROPERTY_TYPE_CONFIG: Record<PropertyType, PropertyTypeConfig> = {
  apartment: {
    group: "residential",
    listingTypes: ALL,
    shortTermRent: "furnished",
    fields: ["bedrooms", "bathrooms", "floorNumber", "ageYears", "furnished", "parking", "garden", "pool", "elevator", "amenities"],
    ownPlot: false,
    unit: true,
    photosRequired: true,
    slug: "apartments",
    words: ["شقة", "شقه", "شقق", "apartment", "apartments", "flat", "flats"],
  },
  villa: {
    group: "residential",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: HOME,
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "villas",
    words: ["فيلا", "فلل", "فيلل", "قصر", "قصور", "villa", "villas", "palace", "palaces"],
  },
  house: {
    group: "residential",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: HOME,
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "houses",
    words: ["بيت", "بيوت", "منزل", "منازل", "دار", "house", "houses"],
  },
  townhouse: {
    group: "residential",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: HOME,
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "townhouses",
    words: ["تاون هاوس", "تاونهاوس", "townhouse", "townhouses"],
  },
  residential_building: {
    group: "residential",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: BUILDING,
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "residential-buildings",
    words: ["عمارة", "عماره", "عمارات", "بناية", "بنايه", "residential building"],
  },
  hotel_apartment: {
    group: "residential",
    listingTypes: ALL,
    shortTermRent: "always",
    fields: ["bedrooms", "bathrooms", "floorNumber", "ageYears", "furnished", "parking", "pool", "elevator", "amenities"],
    ownPlot: false,
    unit: true,
    photosRequired: true,
    slug: "hotel-apartments",
    words: ["شقة فندقية", "شقق فندقية", "اجنحة فندقية", "جناح فندقي", "hotel apartment", "hotel apartments", "suite", "suites"],
  },
  room: {
    group: "residential",
    listingTypes: ["rent"],
    shortTermRent: "never",
    fields: ["bathrooms", "floorNumber", "furnished", "amenities"],
    ownPlot: false,
    unit: false,
    photosRequired: true,
    slug: "rooms",
    words: ["غرفة", "غرفه", "غرف", "سكن طلاب", "سكن طالبات", "room", "rooms", "student housing"],
  },
  chalet: {
    group: "leisure",
    listingTypes: ALL,
    shortTermRent: "always",
    fields: ["bedrooms", "bathrooms", "floors", "ageYears", "furnished", "parking", "garden", "pool", "amenities"],
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "chalets",
    words: ["شاليه", "شاليهات", "chalet", "chalets"],
  },
  farm: {
    group: "leisure",
    listingTypes: ALL,
    shortTermRent: "always",
    fields: ["bedrooms", "bathrooms", "ageYears", "furnished", "parking", "garden", "pool", "amenities"],
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "farms",
    words: ["مزرعة", "مزرعه", "مزارع", "farm", "farms"],
  },
  shop: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: ["floorNumber", "ageYears", "parking", "amenities"],
    ownPlot: false,
    unit: true,
    photosRequired: true,
    slug: "shops",
    words: ["محل", "محلات", "دكان", "shop", "shops", "store front"],
  },
  office: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: ["bathrooms", "floorNumber", "ageYears", "furnished", "parking", "elevator", "amenities"],
    ownPlot: false,
    unit: true,
    photosRequired: true,
    slug: "offices",
    words: ["مكتب", "مكاتب", "office", "offices"],
  },
  clinic: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: ["bathrooms", "floorNumber", "ageYears", "furnished", "parking", "elevator", "amenities"],
    ownPlot: false,
    unit: true,
    photosRequired: true,
    slug: "clinics",
    words: ["عيادة", "عياده", "عيادات", "clinic", "clinics"],
  },
  showroom: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: ["floorNumber", "ageYears", "parking", "amenities"],
    ownPlot: false,
    unit: true,
    photosRequired: true,
    slug: "showrooms",
    words: ["معرض", "معارض", "صالة عرض", "showroom", "showrooms"],
  },
  warehouse: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: ["ageYears", "parking", "amenities"],
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "warehouses",
    words: ["مستودع", "مستودعات", "مخزن", "مخازن", "warehouse", "warehouses"],
  },
  commercial_building: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: BUILDING,
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "commercial-buildings",
    words: ["مجمع تجاري", "مجمعات تجارية", "عمارة تجارية", "commercial building", "commercial complex"],
  },
  mixed_use_building: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: BUILDING,
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "mixed-use-buildings",
    words: ["سكني تجاري", "mixed use", "mixed-use"],
  },
  hotel: {
    group: "commercial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: ["floors", "ageYears", "parking", "pool", "elevator", "amenities"],
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "hotels",
    words: ["فندق", "فنادق", "hotel", "hotels"],
  },
  factory: {
    group: "industrial",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: ["ageYears", "parking"],
    ownPlot: true,
    unit: false,
    photosRequired: true,
    slug: "factories",
    words: ["مصنع", "مصانع", "منشأة صناعية", "factory", "factories"],
  },
  land: {
    group: "land",
    listingTypes: ALL,
    shortTermRent: "never",
    fields: [],
    ownPlot: false,
    unit: false,
    photosRequired: false,
    slug: "land",
    words: ["ارض", "أرض", "اراضي", "أراضي", "قطعة ارض", "land", "lands", "plot", "plots"],
  },
};

export const typeConfig = (t: PropertyType): PropertyTypeConfig => PROPERTY_TYPE_CONFIG[t];
export const groupOf = (t: PropertyType): PropertyGroup => PROPERTY_TYPE_CONFIG[t].group;
export const typesInGroup = (g: PropertyGroup): PropertyType[] => PROPERTY_TYPES.filter((t) => PROPERTY_TYPE_CONFIG[t].group === g);
export const hasField = (t: PropertyType, f: DetailField): boolean => PROPERTY_TYPE_CONFIG[t].fields.includes(f);
export const isLand = (t: PropertyType): boolean => t === "land";
export const photosRequired = (t: PropertyType): boolean => PROPERTY_TYPE_CONFIG[t].photosRequired;
/**
 * Tenure (SPEC §4.1, 7g): every type that is a property in its own right; a room is let inside someone else's
 * home, so it has none. Which values a country offers is its own setting (`countries.tenure_options`).
 */
export const hasTenure = (t: PropertyType): boolean => t !== "room";
/** Service charge (SPEC §4.1, 7g): units inside a building (the type config's `unit`), which share common costs. */
export const hasServiceCharge = (t: PropertyType): boolean => PROPERTY_TYPE_CONFIG[t].unit;

/** Rent periods allowed for a type; short-term only when the type allows it (furnished apartments: `furnished` yes/partial). */
export function allowedRentPeriods(t: PropertyType, furnished?: "yes" | "no" | "partial" | null): RentPeriod[] {
  const cfg = PROPERTY_TYPE_CONFIG[t];
  const shortTerm = cfg.shortTermRent === "always" || (cfg.shortTermRent === "furnished" && (furnished === "yes" || furnished === "partial"));
  return RENT_PERIODS.filter((p) => shortTerm || !(SHORT_TERM_RENT_PERIODS as readonly string[]).includes(p));
}

/** Rent periods a type can ever have (furnished or not): the wizard's type step offers these. */
export function possibleRentPeriods(t: PropertyType): RentPeriod[] {
  return allowedRentPeriods(t, "yes");
}

export const isShortTerm = (p: RentPeriod | null | undefined): boolean => p !== null && p !== undefined && (SHORT_TERM_RENT_PERIODS as readonly string[]).includes(p);

/** Arabic letter variants folded, tatweel and diacritics dropped, lowercase Latin, single spaces. */
export function normalizeTypeWord(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

const TYPE_WORDS: Array<{ words: string[]; type: PropertyType }> = PROPERTY_TYPES.flatMap((type) =>
  PROPERTY_TYPE_CONFIG[type].words.map((w) => ({ words: normalizeTypeWord(w).split(" "), type })),
)
  // Longest phrases first, so "شقق فندقية" wins over "شقق".
  .sort((a, b) => b.words.length - a.words.length);

/**
 * Splits type words out of a text query (SPEC §5.6): "شقق للبيع عبدون" → types [apartment],
 * rest "للبيع عبدون". Only whole words (or whole phrases) match.
 */
export function extractTypeWords(q: string): { types: PropertyType[]; rest: string } {
  const tokens = normalizeTypeWord(q).split(" ").filter(Boolean);
  const original = q.normalize("NFKC").trim().split(/\s+/).filter(Boolean);
  const keep = tokens.map(() => true);
  const types = new Set<PropertyType>();
  for (const { words, type } of TYPE_WORDS) {
    for (let i = 0; i + words.length <= tokens.length; i++) {
      if (!keep.slice(i, i + words.length).every(Boolean)) continue;
      if (words.every((w, k) => tokens[i + k] === w)) {
        types.add(type);
        for (let k = 0; k < words.length; k++) keep[i + k] = false;
      }
    }
  }
  // Same token count unless NFKC/space handling differs; fall back to the normalized tokens.
  const source = original.length === tokens.length ? original : tokens;
  // In the config's order, so the same query always gives the same filter.
  return { types: PROPERTY_TYPES.filter((t) => types.has(t)), rest: source.filter((_, i) => keep[i]).join(" ") };
}
