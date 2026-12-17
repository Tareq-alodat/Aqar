import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Knex } from "knex";
import { AMENITY_TAGS, type ListingType, type RentPeriod } from "../../../../app/kernel/shared";
import { type PropertyType } from "../../../../app/modules/listings/shared";
import { hasField, typeConfig, type ApartmentStyle, type LandZoning } from "../../../../app/modules/listings/shared";
import { COMMISSION_TERMS_VERSION } from "../../../../app/modules/deals/shared";
import type { Secrets } from "../../../kernel";
import { protectPhone } from "../../../kernel";
import { insertListing, LOCATION_PRIVACY, propertyIdOf } from "../../../modules/listings";
import { computeDisplayPoint, destination, findAdminAreaForPoint, type LngLat } from "../../../modules/geo";
import type { PhotoSource } from "./photos";

/**
 * Listings from the dev fixture `../data/jo-listings.json` (built by
 * scripts/build-seed-fixture.ts): real-area listings (mostly Amman) and
 * synthetic ones in the other 11 governorates, plus `EXTRA_LISTINGS` for the property types
 * the fixture CSV has no rows for (SPEC §4.1 taxonomy). The fixture only has a kind,
 * an area and image keywords; everything else is generated here —
 * deterministically (fixed random seed) — with prices by area tier
 * (west Amman > middle > east Amman > other cities > rural). Every listing
 * goes through the same steps as a submitted one: area from the pin,
 * approximate public point stored once, encrypted lister phone, commission
 * terms version and rate; supervisor assignment runs after (01_dev_data).
 */

/** Fixture kinds: the property types, plus penthouse and studio (apartments with a style, SPEC §4.1). */
export type Kind = PropertyType | "penthouse" | "studio";

export interface FixtureListing {
  id: string;
  synthetic: boolean;
  kind: Kind;
  area: string;
  place?: { ar: string; en: string; lng: number; lat: number; radiusM: number };
  photos: string[][];
}

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "jo-listings.json");

export function loadFixture(): FixtureListing[] {
  return (JSON.parse(readFileSync(FIXTURE, "utf8")) as { listings: FixtureListing[] }).listings;
}

/** Kind → property type; a penthouse is an apartment with style `roof`, a studio one with style `studio`. */
export const KIND_TYPE: Record<Kind, PropertyType> = {
  apartment: "apartment",
  penthouse: "apartment",
  studio: "apartment",
  villa: "villa",
  house: "house",
  townhouse: "townhouse",
  residential_building: "residential_building",
  hotel_apartment: "hotel_apartment",
  room: "room",
  chalet: "chalet",
  farm: "farm",
  shop: "shop",
  office: "office",
  clinic: "clinic",
  showroom: "showroom",
  warehouse: "warehouse",
  commercial_building: "commercial_building",
  mixed_use_building: "mixed_use_building",
  hotel: "hotel",
  factory: "factory",
  land: "land",
};
export const KIND_STYLE: Partial<Record<Kind, ApartmentStyle>> = { penthouse: "roof", studio: "studio" };

/**
 * Listings for the types the fixture CSV has no rows for (deterministic, real areas). Same shape as
 * the fixture; ids `x…`.
 */
export const EXTRA_LISTINGS: FixtureListing[] = (
  [
    ["townhouse", "عمان / عمان / دابوق", [["townhouse", "exterior"], ["house", "livingroom"], ["garden", "house"]]],
    ["townhouse", "عمان / عمان / خلدا", [["townhouse", "exterior"], ["house", "kitchen"], ["garden", "house"]]],
    ["townhouse", "عمان / عمان / الجندويل", [["townhouse", "exterior"], ["house", "livingroom"], ["house", "bedroom"]]],
    ["residential_building", "عمان / عمان / تلاع العلي", [["residential", "building"], ["apartment", "building"], ["building", "facade"]]],
    ["residential_building", "عمان / عمان / الجبيهة", [["residential", "building"], ["building", "facade"], ["apartment", "building"]]],
    ["residential_building", "الزرقاء / الزرقاء", [["residential", "building"], ["building", "facade"], ["apartment", "building"]]],
    ["hotel_apartment", "عمان / عمان / الشميساني", [["hotel", "suite"], ["hotel", "bedroom"], ["apartment", "livingroom"]]],
    ["hotel_apartment", "عمان / عمان / الصويفية", [["hotel", "suite"], ["hotel", "room"], ["apartment", "kitchen"]]],
    ["hotel_apartment", "العقبة / العقبة", [["hotel", "suite"], ["sea", "view", "balcony"], ["hotel", "bedroom"]]],
    ["room", "عمان / عمان / الجبيهة", [["student", "room"], ["bedroom", "desk"], ["dormitory"]]],
    ["room", "إربد / إربد", [["student", "room"], ["bedroom", "desk"], ["dormitory"]]],
    ["room", "عمان / عمان / تلاع العلي", [["bedroom", "furnished"], ["bedroom", "desk"], ["apartment", "kitchen"]]],
    ["clinic", "عمان / عمان / الشميساني", [["clinic", "interior"], ["medical", "office"], ["doctor", "office"]]],
    ["clinic", "عمان / عمان / الجاردنز", [["clinic", "interior"], ["medical", "office"], ["waiting", "room"]]],
    ["clinic", "إربد / إربد", [["clinic", "interior"], ["medical", "office"], ["doctor", "office"]]],
    ["showroom", "عمان / عمان / الرابية", [["showroom", "interior"], ["store", "glass", "front"], ["retail", "interior"]]],
    ["showroom", "الزرقاء / الزرقاء", [["showroom", "interior"], ["car", "showroom"], ["retail", "interior"]]],
    ["warehouse", "عمان / عمان / ماركا الشمالية", [["warehouse", "interior"], ["warehouse", "exterior"], ["storage", "shelves"]]],
    ["warehouse", "الزرقاء / الزرقاء", [["warehouse", "interior"], ["warehouse", "exterior"], ["loading", "dock"]]],
    ["warehouse", "عمان / عمان / طبربور", [["warehouse", "interior"], ["warehouse", "exterior"], ["storage", "shelves"]]],
    ["commercial_building", "عمان / عمان / الشميساني", [["office", "building"], ["commercial", "building"], ["building", "facade"]]],
    ["commercial_building", "عمان / عمان / الصويفية", [["commercial", "building"], ["shopping", "mall"], ["building", "facade"]]],
    ["mixed_use_building", "عمان / عمان / جبل عمان", [["mixed", "use", "building"], ["shops", "street"], ["building", "facade"]]],
    ["mixed_use_building", "إربد / إربد", [["building", "shops"], ["commercial", "street"], ["building", "facade"]]],
    ["hotel", "العقبة / العقبة", [["hotel", "exterior"], ["hotel", "lobby"], ["hotel", "pool"]]],
    ["hotel", "عمان / عمان / جبل عمان", [["hotel", "exterior"], ["hotel", "lobby"], ["hotel", "room"]]],
    ["factory", "الزرقاء / الزرقاء", [["factory", "exterior"], ["industrial", "building"], ["factory", "interior"]]],
    ["factory", "عمان / عمان / ماركا الشمالية", [["factory", "exterior"], ["industrial", "building"], ["warehouse", "exterior"]]],
  ] as Array<[Kind, string, string[][]]>
).map(([kind, area, photos], i) => ({ id: `x${String(i + 1).padStart(3, "0")}`, synthetic: false, kind, area, photos }));

export type Tier = "amman_west" | "amman_mid" | "amman_east" | "city" | "rural";
export const TIERS: readonly Tier[] = ["amman_west", "amman_mid", "amman_east", "city", "rural"];

const AMMAN_WEST = new Set([
  "عبدون", "عبدون الجنوبي", "دابوق", "خلدا", "الرابية", "ام اذينة الغربي", "ام اذينة الشرقي", "الصويفية", "جبل عمان", "الشميساني",
  "تلاع العلي", "أم السماق", "الجاردنز", "الجندويل", "الرونق", "الصحابة", "المدينة الطبية", "التلاع الشمالي", "الروابي", "اللويبدة", "جبل اللويبدة",
]);
const AMMAN_EAST = new Set([
  "الامير حمزة", "اسكان ماركا الجديد", "اسكان ماركا القديم", "ماركا الشمالية", "ماركا الجنوبية", "مخيم الوحدات", "جبل النصر", "جبل التاج",
  "جبل الأشرفية", "الهاشمي الشمالي", "الهاشمي الجنوبي", "طبربور", "عين غزال", "المحطة", "البلد", "الرصيفة",
]);
/** Towns that count as cities (governorate centres, Aqaba, the Dead Sea resorts). */
const CITY_PLACES = new Set(["Irbid", "Ramtha", "Zarqa", "Russeifa", "Salt", "Fuheis", "Ain Al-Basha", "Dead Sea", "Mafraq", "Aqaba", "South Beach", "Madaba", "Jerash", "Karak", "Ajloun", "Ma'an", "Wadi Musa", "Tafilah"]);

export function tierFor(areaPath: string, place?: { en: string }): Tier {
  const names = areaPath.split(" / ");
  if (names[0] === "عمان" && names.length === 3) {
    const leaf = names[2]!;
    return AMMAN_WEST.has(leaf) ? "amman_west" : AMMAN_EAST.has(leaf) ? "amman_east" : "amman_mid";
  }
  if (place) return CITY_PLACES.has(place.en) ? "city" : "rural";
  // A real-area listing outside Amman (e.g. a governorate centre).
  return "city";
}

type Range = [number, number];
const T = (west: Range, mid: Range, east: Range, city: Range, rural: Range): Record<Tier, Range> => ({
  amman_west: west,
  amman_mid: mid,
  amman_east: east,
  city,
  rural,
});

/** Sale price per m² (JOD); land per m² of plot. */
export const SALE_PER_SQM: Record<Kind, Record<Tier, Range>> = {
  apartment: T([850, 1300], [600, 850], [380, 600], [350, 550], [250, 400]),
  penthouse: T([950, 1450], [680, 950], [430, 650], [400, 600], [280, 420]),
  studio: T([900, 1350], [650, 900], [420, 640], [380, 580], [280, 420]),
  villa: T([1100, 1800], [800, 1100], [550, 800], [500, 750], [400, 600]),
  chalet: T([900, 1300], [700, 1000], [500, 750], [700, 1100], [500, 800]),
  house: T([900, 1300], [600, 900], [400, 600], [350, 550], [220, 400]),
  farm: T([150, 300], [100, 200], [60, 120], [30, 80], [15, 60]),
  land: T([450, 900], [220, 450], [120, 250], [60, 160], [8, 45]),
  office: T([1000, 1500], [750, 1000], [500, 750], [450, 700], [350, 500]),
  shop: T([1500, 2500], [1000, 1500], [700, 1100], [600, 1000], [400, 700]),
  townhouse: T([1000, 1500], [700, 1000], [450, 700], [400, 600], [300, 450]),
  residential_building: T([700, 1100], [500, 750], [350, 550], [300, 500], [220, 380]),
  hotel_apartment: T([1100, 1600], [800, 1100], [500, 750], [700, 1100], [400, 650]),
  room: T([700, 1000], [500, 700], [350, 500], [300, 450], [200, 350]),
  clinic: T([1100, 1600], [800, 1100], [550, 800], [500, 750], [350, 550]),
  showroom: T([1400, 2200], [900, 1400], [650, 1000], [550, 900], [400, 650]),
  warehouse: T([400, 700], [300, 500], [220, 380], [180, 320], [120, 250]),
  commercial_building: T([900, 1400], [650, 950], [450, 700], [400, 650], [300, 480]),
  mixed_use_building: T([850, 1300], [600, 900], [420, 650], [380, 600], [280, 450]),
  hotel: T([1200, 1900], [900, 1300], [600, 900], [800, 1300], [500, 800]),
  factory: T([300, 550], [250, 420], [180, 320], [150, 280], [100, 220]),
};

/** Monthly rent (JOD). */
export const RENT_MONTHLY: Record<Kind, Record<Tier, Range>> = {
  apartment: T([500, 1300], [320, 550], [200, 330], [180, 320], [120, 220]),
  penthouse: T([800, 1800], [450, 800], [280, 450], [250, 420], [180, 300]),
  studio: T([320, 650], [220, 350], [150, 230], [130, 220], [100, 160]),
  villa: T([1800, 5000], [1200, 2000], [800, 1200], [700, 1200], [500, 900]),
  chalet: T([900, 2000], [800, 1500], [600, 1000], [700, 1800], [500, 1200]),
  house: T([900, 2200], [600, 1000], [350, 600], [300, 550], [200, 400]),
  farm: T([800, 1500], [600, 1200], [400, 800], [300, 700], [200, 500]),
  land: T([400, 900], [250, 500], [150, 300], [100, 250], [50, 200]),
  office: T([600, 2000], [400, 900], [250, 500], [250, 600], [150, 350]),
  shop: T([900, 2500], [500, 1100], [300, 600], [300, 700], [180, 400]),
  townhouse: T([1100, 2500], [800, 1300], [500, 800], [450, 700], [300, 500]),
  residential_building: T([4000, 9000], [2500, 5000], [1500, 3000], [1200, 2500], [800, 1600]),
  hotel_apartment: T([700, 1500], [500, 900], [350, 600], [450, 900], [300, 500]),
  room: T([180, 350], [120, 220], [80, 150], [80, 150], [60, 110]),
  clinic: T([500, 1300], [350, 700], [220, 400], [220, 450], [150, 300]),
  showroom: T([1500, 4000], [900, 2000], [600, 1200], [500, 1100], [300, 700]),
  warehouse: T([1200, 3000], [900, 2000], [600, 1400], [500, 1200], [300, 800]),
  commercial_building: T([8000, 20000], [5000, 10000], [3000, 6000], [2500, 5000], [1500, 3000]),
  mixed_use_building: T([6000, 14000], [4000, 8000], [2500, 5000], [2000, 4000], [1200, 2500]),
  hotel: T([25000, 60000], [15000, 35000], [10000, 20000], [15000, 40000], [8000, 18000]),
  factory: T([3000, 7000], [2500, 5000], [1800, 3500], [1500, 3000], [1000, 2200]),
};

const SIZE: Record<Kind, Range> = {
  apartment: [95, 230],
  penthouse: [150, 320],
  studio: [35, 65],
  villa: [350, 900],
  chalet: [150, 450],
  house: [140, 380],
  farm: [100, 300],
  land: [500, 3000],
  office: [60, 220],
  shop: [30, 160],
  townhouse: [220, 380],
  residential_building: [600, 1800],
  hotel_apartment: [55, 140],
  room: [14, 28],
  clinic: [70, 180],
  showroom: [120, 450],
  warehouse: [300, 2500],
  commercial_building: [1200, 4500],
  mixed_use_building: [900, 3000],
  hotel: [2500, 9000],
  factory: [800, 5000],
};

/** Plot area (m²) for kinds built on their own plot (SPEC §4.1 `ownPlot`); farms: the whole farm. */
const PLOT: Partial<Record<Kind, Range>> = {
  villa: [500, 1500],
  house: [300, 900],
  townhouse: [250, 500],
  residential_building: [500, 1200],
  chalet: [500, 2000],
  farm: [3000, 15000],
  warehouse: [800, 4000],
  commercial_building: [800, 2500],
  mixed_use_building: [600, 1800],
  hotel: [1500, 6000],
  factory: [2000, 10000],
};

/** Land zoning by price tier (seed only). */
const ZONING: Record<Tier, LandZoning[]> = {
  amman_west: ["residential_a", "residential_b"],
  amman_mid: ["residential_b", "residential_c", "commercial"],
  amman_east: ["residential_c", "residential_d", "industrial"],
  city: ["residential_c", "residential_d", "commercial"],
  rural: ["agricultural", "agricultural", "other"],
};

const LISTING_MIX: Record<Kind, Partial<Record<ListingType, number>>> = {
  apartment: { sale: 55, rent: 40, exchange: 5 },
  penthouse: { sale: 70, rent: 30 },
  studio: { rent: 80, sale: 20 },
  villa: { sale: 70, rent: 25, exchange: 5 },
  chalet: { rent: 60, sale: 40 },
  house: { sale: 60, rent: 30, exchange: 10 },
  farm: { sale: 60, rent: 40 },
  land: { sale: 85, exchange: 10, rent: 5 },
  office: { rent: 70, sale: 30 },
  shop: { rent: 65, sale: 35 },
  townhouse: { sale: 70, rent: 30 },
  residential_building: { sale: 85, rent: 15 },
  hotel_apartment: { rent: 80, sale: 20 },
  room: { rent: 100 },
  clinic: { rent: 70, sale: 30 },
  showroom: { rent: 70, sale: 30 },
  warehouse: { rent: 60, sale: 40 },
  commercial_building: { sale: 75, rent: 25 },
  mixed_use_building: { sale: 80, rent: 20 },
  hotel: { sale: 85, rent: 15 },
  factory: { sale: 60, rent: 40 },
};

const NAME: Record<Kind, [string, string]> = {
  apartment: ["شقة", "Apartment"],
  penthouse: ["شقة روف", "Penthouse"],
  studio: ["استوديو", "Studio"],
  villa: ["فيلا", "Villa"],
  chalet: ["شاليه", "Chalet"],
  house: ["بيت مستقل", "House"],
  farm: ["مزرعة", "Farm"],
  land: ["قطعة أرض", "Land plot"],
  office: ["مكتب", "Office"],
  shop: ["محل تجاري", "Shop"],
  townhouse: ["تاون هاوس", "Townhouse"],
  residential_building: ["عمارة سكنية", "Residential building"],
  hotel_apartment: ["شقة فندقية", "Hotel apartment"],
  room: ["غرفة", "Room"],
  clinic: ["عيادة", "Clinic"],
  showroom: ["معرض", "Showroom"],
  warehouse: ["مستودع", "Warehouse"],
  commercial_building: ["مجمع تجاري", "Commercial building"],
  mixed_use_building: ["عمارة سكنية تجارية", "Mixed-use building"],
  hotel: ["فندق", "Hotel"],
  factory: ["مصنع", "Factory"],
};
const TYPE: Record<ListingType, [string, string]> = { sale: ["للبيع", "for sale"], rent: ["للإيجار", "for rent"], exchange: ["للبدل", "for exchange"] };
const FLOOR_AR = ["الأرضي", "الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن"];
const FLOOR_EN = ["ground", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];
const STREETS = ["الملكة رانيا", "زهران", "مكة", "الأمير حسن", "عبدالله غوشة", "المدينة المنورة", "الجامعة", "الملك عبدالله الثاني", "وصفي التل", "الشهيد"];

export interface Generated {
  propertyType: PropertyType;
  apartmentStyle: ApartmentStyle | null;
  landZoning: LandZoning | null;
  landAreaSqm: number | null;
  listingType: ListingType;
  rentPeriod: RentPeriod | null;
  price: number | null;
  areaSqm: number;
  bedrooms: number | null;
  bathrooms: number | null;
  floors: number | null;
  floorNumber: number | null;
  ageYears: number | null;
  parking: boolean;
  garden: boolean;
  pool: boolean;
  elevator: boolean;
  furnished: "yes" | "no" | "partial" | null;
  amenities: string[];
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
}

function pickWeighted<T extends string>(random: () => number, weights: Partial<Record<T, number>>): T {
  const entries = Object.entries(weights) as Array<[T, number]>;
  let r = random() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) if ((r -= w) < 0) return k;
  return entries.at(-1)![0];
}

/**
 * Arabic counted nouns for the generated texts (UX review 2026-12: "غرفة نوم واحدة", not "1 غرفة نوم"): one → the
 * noun and «واحد/واحدة» after it, two → the dual, 3–10 → the number and the plural, 11 and more → the number and the
 * singular (accusative "ً" when the singular takes it).
 */
interface ArabicNoun {
  one: string;
  /** "واحدة" for a feminine noun, else "واحد". */
  feminine: boolean;
  two: string;
  plural: string;
  /** The singular after 11–99 (with tanween al-fath where it takes one, e.g. «حماماً»). */
  many: string;
  /** Words after the noun that stay as they are ("نوم" in «غرفة نوم»). */
  tail?: string;
}
const withTail = (word: string, tail?: string) => (tail ? `${word} ${tail}` : word);
export function arabicCount(n: number, noun: ArabicNoun): string {
  if (n === 1) return `${withTail(noun.one, noun.tail)} ${noun.feminine ? "واحدة" : "واحد"}`;
  if (n === 2) return withTail(noun.two, noun.tail);
  if (n >= 3 && n <= 10) return `${n} ${withTail(noun.plural, noun.tail)}`;
  return `${n} ${withTail(noun.many, noun.tail)}`;
}
export const AR_BEDROOM: ArabicNoun = { one: "غرفة", feminine: true, two: "غرفتا", plural: "غرف", many: "غرفة", tail: "نوم" };
export const AR_ROOM: ArabicNoun = { one: "غرفة", feminine: true, two: "غرفتان", plural: "غرف", many: "غرفة" };
export const AR_BATHROOM: ArabicNoun = { one: "حمام", feminine: false, two: "حمامان", plural: "حمامات", many: "حماماً" };

/**
 * Plausible fields for one listing (kind, tier, place names), from `random` (deterministic). `sizeScale` scales the
 * built area and the plot (the test markets: German homes are smaller than Jordanian ones); 1 keeps Jordan's data.
 */
export function generateListing(kind: Kind, tier: Tier, place: { ar: string; en: string }, random: () => number, sizeScale = 1): Generated {
  const between = (r: Range) => r[0] + random() * (r[1] - r[0]);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)]!;
  const propertyType = KIND_TYPE[kind];
  const cfg = typeConfig(propertyType);
  const listingType = pickWeighted(random, LISTING_MIX[kind]);
  const outdoor = kind === "land" || kind === "farm";
  const isBuilding = kind === "residential_building" || kind === "commercial_building" || kind === "mixed_use_building" || kind === "hotel" || kind === "warehouse" || kind === "factory";
  const sizeRange: Range = kind === "land" && tier === "rural" ? [800, 10000] : SIZE[kind];
  const areaSqm = Math.max(15, Math.round((between(sizeRange) * sizeScale) / 5) * 5);
  const plot = PLOT[kind];
  const landAreaSqm = plot ? Math.round(Math.max(between(plot) * sizeScale, kind === "warehouse" || kind === "factory" ? areaSqm * 1.3 : 0) / 10) * 10 : null;

  const rooms =
    kind === "studio"
      ? 1
      : kind === "apartment"
        ? areaSqm < 110
          ? 2
          : areaSqm < 170
            ? 3
            : pick([3, 4])
        : kind === "penthouse"
          ? pick([3, 4])
          : kind === "villa"
            ? pick([4, 5, 6])
            : kind === "townhouse"
              ? pick([3, 4])
              : kind === "house"
                ? Math.min(pick([3, 4, 5]), Math.max(2, Math.floor(areaSqm / 40)))
                : kind === "chalet"
                  ? Math.min(pick([2, 3, 4]), Math.max(1, Math.floor(areaSqm / 50)))
                  : kind === "hotel_apartment"
                    ? pick([1, 1, 2])
                    : kind === "farm"
                      ? pick([2, 3])
                      : null;
  const baths = rooms === null ? (kind === "office" || kind === "clinic" ? pick([1, 2]) : kind === "room" ? 1 : null) : Math.max(1, Math.min(rooms, Math.round(rooms * 0.75 + random())));
  const floorNumber =
    kind === "penthouse"
      ? pick([4, 5, 6, 7])
      : kind === "apartment" || kind === "studio" || kind === "room"
        ? pick([0, 1, 1, 2, 2, 3, 4, 5])
        : kind === "office" || kind === "clinic" || kind === "hotel_apartment"
          ? pick([1, 2, 3, 4, 5, 6])
          : kind === "shop" || kind === "showroom"
            ? 0
            : null;
  const floors =
    kind === "villa" || kind === "townhouse"
      ? pick([2, 3])
      : kind === "house" || kind === "chalet"
        ? pick([1, 2])
        : kind === "residential_building" || kind === "mixed_use_building"
          ? pick([3, 4, 5, 6])
          : kind === "commercial_building"
            ? pick([3, 4, 5, 6, 8])
            : kind === "hotel"
              ? pick([4, 6, 8, 10, 12])
              : null;
  const ageYears = kind === "land" ? null : Math.round(between([0, kind === "villa" ? 15 : 25]));
  const tall = (floorNumber ?? 0) >= 2 || (floors ?? 0) >= 3;
  const elevator = tall && random() > 0.2;
  const pool =
    kind === "chalet" ? random() > 0.15 : kind === "villa" || kind === "hotel" ? random() > 0.5 : (kind === "farm" || kind === "hotel_apartment") && random() > 0.6;
  const garden = kind === "villa" || kind === "chalet" || kind === "farm" || ((kind === "house" || kind === "townhouse") && random() > 0.4);
  const parking = !outdoor && kind !== "studio" && kind !== "room" ? random() > 0.25 : kind === "farm";
  const furnished: Generated["furnished"] = outdoor
    ? null
    : kind === "hotel_apartment"
      ? "yes"
      : kind === "studio" || kind === "chalet" || kind === "room"
        ? pick(["yes", "yes", "partial"])
        : pick(["no", "no", "no", "partial", "yes"]);
  const amenities = outdoor || isBuilding ? [] : AMENITY_TAGS.filter(() => random() < 0.25);

  // Rent period: short-term (daily/weekly) only where the type allows it (SPEC §4.1, §19).
  const shortTerm = cfg.shortTermRent === "always" || (cfg.shortTermRent === "furnished" && furnished === "yes" && random() < 0.3);
  const rentPeriod: RentPeriod | null =
    listingType !== "rent"
      ? null
      : shortTerm
        ? kind === "farm"
          ? pick(["daily", "daily", "yearly"] as const)
          : pick(["daily", "daily", "weekly", "monthly"] as const)
        : outdoor || isBuilding || random() < 0.25
          ? "yearly"
          : "monthly";

  let price: number | null = null;
  if (listingType === "sale") {
    // Farms are priced by their plot plus the farmhouse; everything else by its own area.
    const base = kind === "farm" ? landAreaSqm! * between(SALE_PER_SQM.farm[tier]) + between([40_000, 120_000]) : areaSqm * between(SALE_PER_SQM[kind][tier]);
    price = Math.round(base / 1000) * 1000;
  } else if (listingType === "rent") {
    const monthly = between(RENT_MONTHLY[kind][tier]);
    const amount = { daily: monthly * 0.1, weekly: monthly * 0.35, monthly, yearly: monthly * 12 * 0.95 }[rentPeriod!];
    price = Math.round(amount / (rentPeriod === "daily" || rentPeriod === "weekly" ? 5 : 10)) * (rentPeriod === "daily" || rentPeriod === "weekly" ? 5 : 10);
  }

  // ── Text (written for the seed; no source text) ──
  const [kindAr, kindEn] = NAME[kind];
  const [typeAr, typeEn] = TYPE[listingType];
  const furnishedAr = furnished === "yes" && listingType === "rent" ? " مفروشة" : "";
  const furnishedEn = furnished === "yes" && listingType === "rent" ? "Furnished " : "";
  const roomsAr = rooms && (kind === "apartment" || kind === "penthouse") ? ` ${rooms === 2 ? "بغرفتي نوم" : `من ${arabicCount(rooms, AR_BEDROOM)}`}` : "";
  const roomsEn = rooms && (kind === "apartment" || kind === "penthouse") ? `${rooms}-bedroom ` : "";
  const plainTitle = kind === "chalet" || kind === "studio" || kind === "hotel_apartment" || kind === "room" || isBuilding || cfg.group === "commercial";
  const titleAr = `${kindAr}${roomsAr}${plainTitle ? "" : furnishedAr} ${typeAr} في ${place.ar}`.replace(/\s+/g, " ");
  const prefixed = Boolean((plainTitle ? "" : furnishedEn) || roomsEn);
  const titleEn = `${plainTitle ? "" : furnishedEn}${roomsEn}${prefixed ? kindEn.toLowerCase() : kindEn} ${typeEn} in ${place.en}`.replace(/^./, (c) => c.toUpperCase());

  const ar: string[] = [];
  const en: string[] = [];
  if (kind === "land") {
    ar.push(`قطعة أرض مساحتها ${areaSqm} م² في ${place.ar}.`);
    en.push(`A ${areaSqm} m² plot in ${place.en}.`);
    const notes: Array<[string, string]> = [
      ["مستوية وسهلة البناء.", "Level and easy to build on."],
      ["على شارعين معبدين.", "On two paved roads."],
      ["إطلالة مفتوحة وموقع هادئ.", "Open views in a quiet spot."],
      ["قريبة من الشارع الرئيسي والخدمات.", "Close to the main road and services."],
      ["مخدومة بالماء والكهرباء.", "Water and electricity available."],
    ];
    const n = pick(notes);
    ar.push(n[0]);
    en.push(n[1]);
  } else if (kind === "farm") {
    ar.push(`مزرعة مساحتها ${landAreaSqm} م² في ${place.ar} مع بيت ريفي ${rooms === 2 ? "بغرفتين" : `من ${arabicCount(rooms ?? 0, AR_ROOM)}`}.`);
    en.push(`A ${landAreaSqm} m² farm in ${place.en} with a ${rooms}-room farmhouse.`);
    ar.push(pick(["فيها أشجار زيتون ومثمرة وبئر ماء.", "مسوّرة بالكامل ومزروعة بأشجار مثمرة.", "مناسبة للاستجمام أو الاستثمار الزراعي."]));
    en.push(pick(["Olive and fruit trees and a water well.", "Fully fenced and planted with fruit trees.", "Suits weekends away or farming."]));
  } else if (isBuilding) {
    ar.push(`${kindAr} بمساحة بناء ${areaSqm} م²${landAreaSqm ? ` على أرض مساحتها ${landAreaSqm} م²` : ""}${floors ? ` من ${floors} طوابق` : ""} في ${place.ar}.`);
    en.push(`A ${kindEn.toLowerCase()} with ${areaSqm} m² built${landAreaSqm ? ` on a ${landAreaSqm} m² plot` : ""}${floors ? ` over ${floors} floors` : ""} in ${place.en}.`);
    const notes: Array<[string, string]> =
      kind === "warehouse" || kind === "factory"
        ? [
            ["مدخل للشاحنات وارتفاع سقف مناسب.", "Truck access and a high ceiling."],
            ["قريب من الطرق الرئيسية.", "Close to the main roads."],
            ["كهرباء صناعية ثلاثية الطور.", "Three-phase industrial power."],
          ]
        : [
            ["مؤجرة بالكامل بدخل ثابت.", "Fully let with a steady income."],
            ["على شارع رئيسي بواجهة واسعة.", "On a main road with a wide frontage."],
            ["قريبة من الخدمات والمواصلات.", "Close to services and transport."],
          ];
    const n = pick(notes);
    ar.push(n[0]);
    en.push(n[1]);
  } else if (kind === "room") {
    ar.push(`غرفة${furnished === "yes" ? " مفروشة" : ""} بمساحة ${areaSqm} م² في ${place.ar}، مع حمام ومطبخ مشترك.`);
    en.push(`A ${areaSqm} m² ${furnished === "yes" ? "furnished " : ""}room in ${place.en}, with a bathroom and a shared kitchen.`);
    ar.push(pick(["مناسبة للطلاب والموظفين.", "قريبة من الجامعة والمواصلات.", "الفواتير مشمولة."]));
    en.push(pick(["Suits students and professionals.", "Close to the university and transport.", "Bills included."]));
  } else if (cfg.group === "commercial") {
    ar.push(`${kindAr} بمساحة ${areaSqm} م²${floorNumber ? ` في الطابق ${FLOOR_AR[floorNumber]}` : " على الشارع"} في ${place.ar}.`);
    en.push(`A ${areaSqm} m² ${kindEn.toLowerCase()}${floorNumber ? ` on the ${FLOOR_EN[floorNumber]} floor` : " at street level"} in ${place.en}.`);
    const notes: Array<[string, string]> =
      kind === "shop" || kind === "showroom"
        ? [
            ["واجهة زجاجية وحركة مارة جيدة.", "Glass front and good foot traffic."],
            ["مناسب لمختلف الأنشطة التجارية.", "Suits many kinds of business."],
            ["قريب من المحلات والبنوك.", "Near shops and banks."],
          ]
        : kind === "clinic"
          ? [
              ["مرخصة كعيادة مع غرفة انتظار.", "Licensed as a clinic, with a waiting room."],
              ["في مجمع طبي قريب من المستشفيات.", "In a medical centre near the hospitals."],
              ["غرفتا كشف ومختبر صغير.", "Two consulting rooms and a small lab."],
            ]
          : [
              ["مقسّم إلى غرف مع قاعة اجتماعات.", "Divided into rooms with a meeting room."],
              ["تكييف مركزي وموقف سيارات.", "Central air conditioning and parking."],
              ["في مبنى إداري حديث.", "In a modern office building."],
            ];
    const n = pick(notes);
    ar.push(n[0]);
    en.push(n[1]);
  } else {
    const floorAr = floorNumber !== null ? ` في الطابق ${FLOOR_AR[floorNumber]}` : floors ? ` من ${floors === 1 ? "طابق واحد" : floors === 2 ? "طابقين" : `${floors} طوابق`}` : "";
    const floorEn = floorNumber !== null ? ` on the ${FLOOR_EN[floorNumber]} floor` : floors ? ` on ${floors === 1 ? "one floor" : `${floors} floors`}` : "";
    ar.push(`${kindAr} بمساحة ${areaSqm} م²${floorAr} في ${place.ar}، فيها ${arabicCount(rooms ?? 0, AR_BEDROOM)} و${arabicCount(baths ?? 0, AR_BATHROOM)}.`);
    en.push(`A ${areaSqm} m² ${kindEn.toLowerCase()}${floorEn} in ${place.en} with ${rooms} bedroom${rooms === 1 ? "" : "s"} and ${baths} bathroom${baths === 1 ? "" : "s"}.`);
    const extras: Array<[string, string]> = [];
    if (landAreaSqm) extras.push([`على أرض مساحتها ${landAreaSqm} م².`, `On a ${landAreaSqm} m² plot.`]);
    if (pool) extras.push(["مسبح خاص.", "Private pool."]);
    if (garden) extras.push(["حديقة خارجية.", "Outdoor garden."]);
    if (elevator) extras.push(["مصعد.", "Lift."]);
    if (parking) extras.push(["موقف سيارات.", "Parking."]);
    if (furnished === "yes") extras.push(["مفروشة بالكامل.", "Fully furnished."]);
    extras.push(
      pick<[string, string]>([
        ["تشطيبات حديثة وإطلالة مفتوحة.", "Modern finishes and an open view."],
        ["قريبة من المدارس والخدمات.", "Close to schools and services."],
        ["حي هادئ وجيران مريحون.", "A quiet, friendly neighbourhood."],
        ["تدفئة مركزية ومطبخ راكب.", "Central heating and a fitted kitchen."],
      ]),
    );
    ar.push(extras.map((e) => e[0]).join(" "));
    en.push(extras.map((e) => e[1]).join(" "));
  }

  // Only the fields the type has (SPEC §4.1), like a listing saved through the wizard.
  const has = (f: Parameters<typeof hasField>[1]) => hasField(propertyType, f);
  return {
    propertyType,
    apartmentStyle: KIND_STYLE[kind] ?? null,
    landZoning: propertyType === "land" ? pick(ZONING[tier]) : null,
    landAreaSqm: cfg.ownPlot ? landAreaSqm : null,
    listingType,
    rentPeriod,
    price,
    areaSqm,
    bedrooms: has("bedrooms") ? rooms : null,
    bathrooms: has("bathrooms") ? baths : null,
    floors: has("floors") ? floors : null,
    floorNumber: has("floorNumber") ? floorNumber : null,
    ageYears: has("ageYears") ? ageYears : null,
    parking: has("parking") && parking,
    garden: has("garden") && garden,
    pool: has("pool") && pool,
    elevator: has("elevator") && elevator,
    furnished: has("furnished") ? furnished : null,
    amenities: has("amenities") ? amenities : [],
    titleAr,
    titleEn,
    descriptionAr: ar.join(" "),
    descriptionEn: en.join(" "),
  };
}


async function areaIdByPath(knex: Knex, areaPath: string, cache: Map<string, { id: number; level: string; nameAr: string; nameEn: string }>) {
  const hit = cache.get(areaPath);
  if (hit) return hit;
  let parent: number | null = null;
  let row: { id: number; level: string; name_ar: string; name_en: string } | undefined;
  for (const name of areaPath.split(" / ")) {
    const q = knex("admin_areas").where({ country_code: "JO", name_ar: name, is_active: true });
    row = await (parent === null ? q.whereNull("parent_id") : q.where({ parent_id: parent })).first("id", "level", "name_ar", "name_en");
    if (!row) throw new Error(`Fixture area not found: ${areaPath}`);
    parent = row.id;
  }
  const out = { id: row!.id, level: row!.level, nameAr: row!.name_ar, nameEn: row!.name_en };
  cache.set(areaPath, out);
  return out;
}

/** A deterministic random point inside an area (ST_GeneratePoints with a fixed seed). */
export async function randomPointIn(knex: Knex, areaId: number, seed: number): Promise<LngLat> {
  const r = await knex.raw<{ rows: Array<{ lng: number; lat: number }> }>(
    `SELECT ST_X(p) AS lng, ST_Y(p) AS lat
       FROM (SELECT (ST_Dump(ST_GeneratePoints(boundary::geometry, 1, ?))).geom AS p FROM admin_areas WHERE id = ?) s`,
    [seed, areaId],
  );
  const p = r.rows[0];
  if (!p) throw new Error(`Could not place a point in area ${areaId}`);
  return { lng: p.lng, lat: p.lat };
}

/** Main town of each governorate and city in our data (lng, lat): where built-up listings go when the area is large. */
export const TOWN_ANCHORS: Record<string, [number, number]> = {
  عمان: [35.9106, 31.9539],
  إربد: [35.85, 32.5556],
  الزرقاء: [36.088, 32.0728],
  العقبة: [35.009, 29.531],
  البلقاء: [35.7272, 32.0392],
  المفرق: [36.2081, 32.3433],
  مادبا: [35.7939, 31.716],
  جرش: [35.8961, 32.2747],
  الكرك: [35.7047, 31.185],
  عجلون: [35.7519, 32.3326],
  معان: [35.7341, 30.1962],
  الطفيلة: [35.604, 30.8375],
};

/** Kinds that may sit outside the built-up area (still near a town and its roads). */
const SPREAD_KINDS = new Set<string>(["land", "farm", "chalet", "factory", "warehouse"]);
const BUILT_RADIUS_M = 2500;
const SPREAD_RADIUS_M = 5000;

/**
 * A realistic pin (dev seed): inside a neighbourhood cell when the area is
 * one (small, built-up); for a governorate or a large city/district, around
 * its main town (or the listing's town) — within ~2.5 km for buildings and
 * ~5 km for land, farms and chalets — clipped to the area's polygon, which in
 * our data never covers the Gulf of Aqaba or the Dead Sea. Deterministic for
 * `random`.
 */
export async function realisticPoint(
  knex: Knex,
  area: { id: number; level: string; nameAr: string },
  kind: string,
  random: () => number,
  seed: number,
  place?: { lng: number; lat: number; radiusM: number },
): Promise<LngLat> {
  if (area.level === "area" && !place) return randomPointIn(knex, area.id, seed);
  const anchorPair = place ? [place.lng, place.lat] : TOWN_ANCHORS[area.nameAr];
  if (!anchorPair) throw new Error(`No town anchor for ${area.level} ${area.nameAr}`);
  const anchor = { lng: anchorPair[0]!, lat: anchorPair[1]! };
  const spread = SPREAD_KINDS.has(kind);
  const radius = spread ? Math.max(SPREAD_RADIUS_M, place?.radiusM ?? 0) : Math.min(BUILT_RADIUS_M, place?.radiusM ?? BUILT_RADIUS_M);
  const inside = async (p: LngLat) =>
    Boolean(
      (
        await knex.raw<{ rows: Array<{ ok: boolean }> }>(
          "SELECT ST_Covers(boundary, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS ok FROM admin_areas WHERE id = ?",
          [p.lng, p.lat, area.id],
        )
      ).rows[0]?.ok,
    );
  for (let i = 0; i < 60; i++) {
    // Uniform over the disc; land/farms/chalets keep at least 1 km from the centre.
    const min = spread ? 1000 / radius : 0;
    const d = Math.sqrt(min * min + random() * (1 - min * min)) * radius;
    const p = destination(anchor, random() * 2 * Math.PI, d);
    if (await inside(p)) return p;
  }
  if (await inside(anchor)) return anchor;
  throw new Error(`Could not place a realistic point in ${area.nameAr}`);
}

/** Photo keyword sets for the scenario listings (by property type; same searches as the fixture kinds). */
export const KIND_KEYWORDS_BY_TYPE: Record<PropertyType, string[][]> = {
  ...(Object.fromEntries(EXTRA_LISTINGS.map((l) => [KIND_TYPE[l.kind], l.photos])) as Partial<Record<PropertyType, string[][]>>),
  apartment: [["apartment", "livingroom"], ["apartment", "bedroom"], ["residential", "building"]],
  villa: [["villa", "house", "exterior"], ["villa", "livingroom"], ["garden", "house"]],
  house: [["house", "exterior"], ["house", "livingroom"], ["house", "kitchen"]],
  chalet: [["chalet", "pool"], ["chalet", "livingroom"], ["chalet", "garden"]],
  farm: [["farm", "house"], ["farm", "trees"], ["farm", "land"]],
  shop: [["shop", "storefront"], ["shop", "interior"], ["commercial", "street"]],
  office: [["office", "interior"], ["office", "desk"], ["office", "building"]],
  land: [["land", "plot"], ["field", "land"], ["empty", "lot"]],
} as Record<PropertyType, string[][]>;

export interface FixtureSeedContext {
  owners: number[];
  agents: number[];
  secrets: Secrets;
  phone: () => string;
  photos: PhotoSource;
}

/** Inserts the fixture listings (published) with photos; returns their ids. */
export async function seedFixtureListings(knex: Knex, ctx: FixtureSeedContext): Promise<number[]> {
  // A separate random stream: the fixture listings never change the core seed's data.
  let a = 20261202;
  const random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const areaCache = new Map<string, { id: number; level: string; nameAr: string; nameEn: string }>();
  const ids: number[] = [];
  const forPhotos: Parameters<PhotoSource["forListings"]>[0] = [];

  for (const [i, f] of [...loadFixture(), ...EXTRA_LISTINGS].entries()) {
    const area = await areaIdByPath(knex, f.area, areaCache);
    const point = await realisticPoint(knex, area, f.kind, random, 5000 + i, f.place);
    const match = await findAdminAreaForPoint(knex, "JO", point);
    const display = computeDisplayPoint(point, LOCATION_PRIVACY.offset, random);
    const place = f.place ?? { ar: area.nameAr, en: area.nameEn };
    const g = generateListing(f.kind, tierFor(f.area, f.place), place, random);
    const amman = f.area.startsWith("عمان");
    // Agents list most Amman apartments; owners the rest.
    const byAgent = amman ? random() < 0.6 : random() < 0.35;
    const owner = byAgent ? ctx.agents[i % ctx.agents.length]! : ctx.owners[i % ctx.owners.length]!;
    const days = 1 + Math.floor(random() * 120);
    const publishedAt = knex.raw(`now() - make_interval(days => ?)`, [days]);
    const phone = protectPhone(ctx.phone(), "JO", ctx.secrets);
    // The property and its listing in one transaction (SPEC §40.1a): the snapshot trigger's row references the listing.
    const row = await knex.transaction((knex) =>
      insertListing(knex, {
        owner_id: owner,
        country_code: "JO",
        admin_area_id: match?.areaId ?? null,
        title_ar: g.titleAr,
        title_en: g.titleEn,
        description_ar: g.descriptionAr,
        description_en: g.descriptionEn,
        property_type: g.propertyType,
        land_zoning: g.landZoning,
        apartment_style: g.apartmentStyle,
        land_area_sqm: g.landAreaSqm,
        listing_type: g.listingType,
        rent_period: g.rentPeriod,
        price: g.price,
        area_sqm: g.areaSqm,
        bedrooms: g.bedrooms,
        bathrooms: g.bathrooms,
        floors: g.floors,
        floor_number: g.floorNumber,
        age_years: g.ageYears,
        parking: g.parking,
        garden: g.garden,
        pool: g.pool,
        elevator: g.elevator,
        furnished: g.furnished,
        amenities: g.amenities,
        point: knex.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [point.lng, point.lat]),
        display_point: knex.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [display.lng, display.lat]),
        location_precision: "approximate",
        address: JSON.stringify(
          g.propertyType === "land" ? {} : { street: `شارع ${STREETS[Math.floor(random() * STREETS.length)]}`, building_number: String(1 + Math.floor(random() * 150)) },
        ),
        owner_phone_encrypted: phone.encrypted,
        owner_phone_hash: phone.hash,
        status: "published",
        // Draws the number the removed featured flag used, so the generated fixture (and the dev data) stays the same.
        ...(random() < 0 ? {} : {}),
        view_count: Math.round(5 + random() * 1200),
        slug: `${f.kind}-${g.listingType}-${place.en}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        published_at: publishedAt,
        commission_payer_type: byAgent ? "agent" : "owner",
        commission_terms_version: COMMISSION_TERMS_VERSION,
        commission_rate: 0.01,
        commission_terms_accepted_at: publishedAt,
      }),
    );
    ids.push(row.id);
    await knex("price_history").insert({ listing_id: row.id, property_id: row.property_id, price: g.price, currency: "JOD", changed_by: owner });
    forPhotos.push({ propertyId: row.id, key: f.id, kind: f.kind, propertyType: g.propertyType, photoSets: f.photos, point });
  }

  const photos = await ctx.photos.forListings(forPhotos);
  // Keyed by listing id (the photo source's `propertyId` is the key it was given).
  for (const [listingId, list] of photos) {
    if (!list.length) continue;
    const propertyId = (await propertyIdOf(knex, listingId))!;
    await knex("property_images").insert(
      list.map((p, order) => ({ listing_id: listingId, property_id: propertyId, url: p.url, thumbnail_url: p.thumbnailUrl, width: p.width, height: p.height, order_index: order })),
    );
  }
  await ctx.photos.writeCredits();
  return ids;
}
