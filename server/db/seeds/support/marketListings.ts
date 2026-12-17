import { readFileSync } from "node:fs";
import path from "node:path";
import type { Knex } from "knex";
import type { ListingType } from "../../../../app/kernel/shared";
import { COMMISSION_TERMS_VERSION } from "../../../../app/modules/deals/shared";
import type { Secrets } from "../../../kernel";
import { protectPhone } from "../../../kernel";
import { LOCATION_PRIVACY, syncListings } from "../../../modules/listings";
import { computeDisplayPoint, findAdminAreaForPoint } from "../../../modules/geo";
import { importBoundaries } from "../../../modules/geo/boundaries/importBoundaries";
import { generateListing, KIND_TYPE, randomPointIn, realisticPoint, type Kind } from "./fixtureListings";

/**
 * Test markets for the development seed (`SEED_MARKETS=KW,EG,DE`): **synthetic** listings in Kuwait, Egypt and
 * Germany, for trying the platform in more than one country. Never real ads: every field is generated (the texts by
 * the same generator as Jordan's fixture listings), the owners are the seeded `@aqar.test` accounts, and the
 * boundaries are the Natural Earth placeholders in `data/boundaries/{KW,EG,DE}/`.
 *
 * Prices are local-currency estimates per town tier (asking prices, late 2026, rounded), not market data. Kuwait
 * and Egypt are ordinary Arabic markets; Germany is listed in Arabic and English like everything else (the site
 * has no German), with no exchange listings (not a German practice).
 */

export type MarketCode = "KW" | "EG" | "DE";
export const MARKET_CODES: readonly MarketCode[] = ["KW", "EG", "DE"];
export const LISTINGS_PER_MARKET = 1000;

type Tier = "prime" | "mid" | "value";
type Range = readonly [number, number];

interface MarketModel {
  /** Town refs (`towns.json`) by tier; any other town is `value`. */
  tiers: Partial<Record<Tier, readonly string[]>>;
  /** Asking price per m² of an apartment (sale) and monthly rent per m², by tier, in the country's currency. */
  salePerSqm: Record<Tier, Range>;
  rentPerSqm: Record<Tier, Range>;
  /** Land per m² of plot, by tier. */
  landPerSqm: Record<Tier, Range>;
  /** Kinds and their weights. */
  mix: Partial<Record<Kind, number>>;
  /** Towns where chalets are (resorts); a chalet is drawn only there. */
  resorts?: readonly string[];
  /** Per-town price factor on top of the tier (e.g. Munich). */
  townFactor?: Record<string, number>;
  /** Rounding of sale prices. */
  saleStep: number;
  /** Scale of built areas and plots against the Jordan generator (German homes are smaller). */
  sizeScale?: number;
  /** Kind factors that differ from `KIND_FACTOR` (e.g. Kuwaiti houses, priced mostly by their land). */
  kindFactor?: Partial<Record<Kind, { sale: number; rent: number }>>;
  noExchange?: boolean;
}

/** Price per m² of each kind relative to an apartment (built area; land is priced by its own table). */
const KIND_FACTOR: Partial<Record<Kind, { sale: number; rent: number }>> = {
  apartment: { sale: 1, rent: 1 },
  penthouse: { sale: 1.25, rent: 1.2 },
  studio: { sale: 1.1, rent: 1.25 },
  villa: { sale: 1.2, rent: 0.9 },
  house: { sale: 0.9, rent: 0.8 },
  townhouse: { sale: 1, rent: 0.9 },
  chalet: { sale: 1, rent: 1.5 },
  room: { sale: 1, rent: 1.4 },
  residential_building: { sale: 0.8, rent: 0.8 },
  hotel_apartment: { sale: 1.15, rent: 1.3 },
  shop: { sale: 1.6, rent: 1.8 },
  office: { sale: 1, rent: 1.05 },
  clinic: { sale: 1.2, rent: 1.25 },
  showroom: { sale: 1.3, rent: 1.4 },
  warehouse: { sale: 0.35, rent: 0.35 },
  commercial_building: { sale: 1, rent: 1 },
  mixed_use_building: { sale: 0.9, rent: 0.9 },
  factory: { sale: 0.3, rent: 0.3 },
};

const MODELS: Record<MarketCode, MarketModel> = {
  // KWD (3 decimals). Apartments 100 m²: ~55k–130k to buy, ~180–450 a month.
  KW: {
    tiers: {
      prime: ["kuwait-city", "dasman", "kaifan", "shamiya", "adailiya", "khaldiya", "qadsiya", "yarmouk", "surra", "mishref", "salwa", "bayan", "jabriya", "rumaithiya", "siddiq", "shaab", "shuwaikh"],
      mid: ["hawalli", "salmiya", "farwaniya", "khaitan", "sabah-al-salem", "qurain", "adan", "fintas", "mangaf", "mahboula", "abu-halifa", "fahaheel", "egaila", "messila", "abu-fatira", "mubarak-al-kabeer", "rabia", "andalus", "omariya", "ardiya", "sabah-al-ahmad-sea-city"],
    },
    salePerSqm: { prime: [800, 1300], mid: [550, 900], value: [350, 600] },
    rentPerSqm: { prime: [3, 4.5], mid: [2.5, 3.5], value: [1.8, 2.8] },
    landPerSqm: { prime: [900, 1800], mid: [500, 1000], value: [200, 500] },
    mix: { apartment: 38, studio: 5, penthouse: 2, house: 13, villa: 9, townhouse: 3, land: 8, shop: 5, office: 6, chalet: 4, residential_building: 4, hotel_apartment: 1, commercial_building: 1, warehouse: 1 },
    resorts: ["sabah-al-ahmad-sea-city", "wafra"],
    saleStep: 500,
    sizeScale: 0.85,
    kindFactor: { house: { sale: 1.6, rent: 0.8 }, villa: { sale: 1.7, rent: 0.9 } },
  },
  // EGP (2 decimals). New Cairo apartment 150 m²: ~7–12 million; a provincial one ~1.3–3 million.
  EG: {
    tiers: {
      prime: ["new-cairo", "sheikh-zayed", "new-capital"],
      mid: ["cairo", "giza", "alexandria", "6th-of-october", "shorouk", "hurghada", "sharm-el-sheikh", "ain-sokhna", "sidi-abdel-rahman", "el-alamein", "mansoura", "port-said", "ismailia", "suez", "luxor"],
    },
    salePerSqm: { prime: [45_000, 80_000], mid: [25_000, 45_000], value: [9_000, 20_000] },
    rentPerSqm: { prime: [200, 350], mid: [120, 220], value: [50, 110] },
    landPerSqm: { prime: [25_000, 60_000], mid: [10_000, 30_000], value: [2_000, 9_000] },
    mix: { apartment: 48, studio: 3, penthouse: 3, villa: 8, townhouse: 5, house: 4, chalet: 9, land: 5, shop: 6, office: 4, clinic: 2, residential_building: 2, hotel_apartment: 1 },
    resorts: ["sidi-abdel-rahman", "el-alamein", "ain-sokhna", "hurghada", "sharm-el-sheikh", "mersa-matruh"],
    saleStep: 10_000,
  },
  // EUR (2 decimals). Munich ~9,000–14,000 €/m², Berlin ~5,000–8,500, eastern towns ~1,800–3,200.
  DE: {
    tiers: {
      prime: ["munich", "frankfurt", "hamburg", "stuttgart", "dusseldorf", "cologne", "berlin", "heidelberg", "freiburg-im-breisgau", "mainz", "wiesbaden", "potsdam"],
      mid: ["hannover", "bremen", "nuremberg", "bonn", "munster", "karlsruhe", "mannheim", "augsburg", "leipzig", "dresden", "regensburg", "ingolstadt", "wurzburg", "kiel", "lubeck", "rosenheim", "ulm", "oldenburg", "osnabruck", "gottingen", "jena", "furth", "essen", "braunschweig", "erfurt", "rostock"],
    },
    salePerSqm: { prime: [5_000, 8_500], mid: [3_000, 5_000], value: [1_800, 3_200] },
    rentPerSqm: { prime: [15, 24], mid: [10, 15], value: [7, 10] },
    landPerSqm: { prime: [800, 2_000], mid: [250, 700], value: [60, 250] },
    townFactor: { munich: 1.35 },
    sizeScale: 0.5,
    mix: { apartment: 55, studio: 5, penthouse: 3, house: 14, townhouse: 8, villa: 2, land: 4, office: 4, shop: 3, residential_building: 2 },
    saleStep: 1_000,
    noExchange: true,
  },
};

interface Town {
  ref: string;
  lng: number;
  lat: number;
  radius_m: number;
}

const loadTowns = (code: MarketCode): Town[] =>
  JSON.parse(readFileSync(path.resolve("data/boundaries", code, "towns.json"), "utf8")) as Town[];

/** Small deterministic PRNG (mulberry32), its own stream per market so the others stay the same. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weighted<T>(random: () => number, items: ReadonlyArray<readonly [T, number]>): T {
  let r = random() * items.reduce((s, [, w]) => s + w, 0);
  for (const [item, w] of items) if ((r -= w) < 0) return item;
  return items.at(-1)![0];
}

export interface MarketSeedContext {
  owners: number[];
  agents: number[];
  secrets: Secrets;
  phone: () => string;
  log?: (line: string) => void;
}

/**
 * Imports the market's placeholder boundaries, inserts `count` published synthetic listings (photos reused from the
 * Jordan seed listings of the same type, when there are any) and returns their ids. Does not activate the country.
 */
export async function seedMarketListings(knex: Knex, code: MarketCode, ctx: MarketSeedContext, count = LISTINGS_PER_MARKET): Promise<number[]> {
  const log = ctx.log ?? (() => {});
  const report = await importBoundaries(knex, code);
  log(`${code} boundaries: ${JSON.stringify(report.byLevel)}`);

  const model = MODELS[code];
  const random = rng({ KW: 414, EG: 818, DE: 276 }[code] * 1000 + 2026);
  const between = (r: Range) => r[0] + random() * (r[1] - r[0]);
  const tierOf = (ref: string): Tier => (model.tiers.prime?.includes(ref) ? "prime" : model.tiers.mid?.includes(ref) ? "mid" : "value");

  const areaRows = (await knex("admin_areas")
    .where({ country_code: code, is_active: true })
    .whereLike("source_ref", "town:%")
    .select("id", "level", "name_ar", "name_en", "source_ref")) as Array<{ id: number; level: string; name_ar: string; name_en: string; source_ref: string }>;
  const areaByRef = new Map(areaRows.map((a) => [a.source_ref.slice("town:".length), a]));
  const towns = loadTowns(code).filter((t) => areaByRef.has(t.ref));
  if (!towns.length) throw new Error(`${code}: no towns imported`);
  // Bigger towns get more listings (radius^1.5: Natural Earth counts metro areas, so plain population over-weights them).
  const townWeights = towns.map((t) => [t, (t.radius_m / 1000) ** 1.5] as const);
  const resortTowns = towns.filter((t) => model.resorts?.includes(t.ref));
  const kinds = (Object.entries(model.mix) as Array<[Kind, number]>).filter(([k]) => k !== "chalet" || resortTowns.length > 0);

  // Photos: reuse the Jordan seed's images of the same property type (no download, same files).
  const imageRows = (await knex("property_images as i")
    .join("properties as p", "p.id", "i.property_id")
    .where("p.country_code", "JO")
    .orderBy(["i.property_id", "i.order_index"])
    .select("p.property_type", "i.property_id", "i.url", "i.thumbnail_url", "i.width", "i.height")) as Array<{
    property_type: string;
    property_id: number;
    url: string;
    thumbnail_url: string;
    width: number;
    height: number;
  }>;
  const photoSets = new Map<string, Array<typeof imageRows>>();
  for (const r of imageRows) {
    const sets = photoSets.get(r.property_type) ?? [];
    const last = sets.at(-1);
    if (last && last[0]!.property_id === r.property_id) last.push(r);
    else sets.push([r]);
    photoSets.set(r.property_type, sets);
  }

  const ids: number[] = [];
  for (let i = 0; i < count; i++) {
    const kind = weighted(random, kinds);
    const town = kind === "chalet" ? resortTowns[Math.floor(random() * resortTowns.length)]! : weighted(random, townWeights);
    const area = areaByRef.get(town.ref)!;
    const tier = tierOf(town.ref);
    // Near the town centre; a centre the coarse coastline leaves outside its area (e.g. Dasman) → anywhere in the area.
    const point = await realisticPoint(knex, { id: area.id, level: area.level, nameAr: area.name_ar }, kind, random, 70_000 + i, {
      lng: town.lng,
      lat: town.lat,
      radiusM: town.radius_m,
    }).catch(() => randomPointIn(knex, area.id, 70_000 + i));
    const match = await findAdminAreaForPoint(knex, code, point);
    const display = computeDisplayPoint(point, LOCATION_PRIVACY.offset, random);
    const g = generateListing(kind, "city", { ar: area.name_ar, en: area.name_en }, random, model.sizeScale ?? 1);

    // Local listing practice: monthly rents (daily/weekly kept for chalets and furnished short stays); no exchange in Germany.
    let listingType: ListingType = g.listingType;
    if (listingType === "exchange" && model.noExchange) listingType = "sale";
    let rentPeriod = listingType === "rent" ? (g.rentPeriod === "yearly" || !g.rentPeriod ? "monthly" : g.rentPeriod) : null;
    if (listingType === "rent" && kind === "chalet" && rentPeriod === "monthly") rentPeriod = "daily";

    const factor = (model.townFactor?.[town.ref] ?? 1) * (0.9 + random() * 0.2);
    const kf = model.kindFactor?.[kind] ?? KIND_FACTOR[kind] ?? { sale: 1, rent: 1 };
    let price: number | null = null;
    if (listingType === "sale") {
      const raw = kind === "land" ? g.areaSqm * between(model.landPerSqm[tier]) : g.areaSqm * between(model.salePerSqm[tier]) * kf.sale;
      price = Math.max(model.saleStep, Math.round((raw * factor) / model.saleStep) * model.saleStep);
    } else if (listingType === "rent") {
      const monthly = (kind === "land" ? g.areaSqm * between(model.landPerSqm[tier]) * 0.004 : g.areaSqm * between(model.rentPerSqm[tier]) * kf.rent) * factor;
      const amount = { daily: monthly * 0.1, weekly: monthly * 0.35, monthly, yearly: monthly * 12 * 0.95 }[rentPeriod!];
      const step = amount >= 10_000 ? 500 : amount >= 1_000 ? 50 : amount >= 100 ? 5 : 1;
      price = Math.max(step, Math.round(amount / step) * step);
    }

    const byAgent = random() < 0.45;
    const owner = byAgent ? ctx.agents[i % ctx.agents.length]! : ctx.owners[i % ctx.owners.length]!;
    const days = 1 + Math.floor(random() * 120);
    const publishedAt = knex.raw(`now() - make_interval(days => ?)`, [days]);
    const phone = protectPhone(ctx.phone(), "JO", ctx.secrets);
    // The property and its listing in one transaction: the snapshot trigger's row references the listing (OR-0b).
    const [row] = await knex.transaction(async (knex) => {
      const rows = await knex("properties")
      .insert({
        owner_id: owner,
        country_code: code,
        admin_area_id: match?.areaId ?? null,
        title_ar: g.titleAr,
        title_en: g.titleEn,
        description_ar: g.descriptionAr,
        description_en: g.descriptionEn,
        property_type: g.propertyType,
        land_zoning: g.landZoning,
        apartment_style: g.apartmentStyle,
        land_area_sqm: g.landAreaSqm,
        listing_type: listingType,
        rent_period: rentPeriod,
        price,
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
        address: JSON.stringify(g.propertyType === "land" ? {} : { building_number: String(1 + Math.floor(random() * 150)) }),
        owner_phone_encrypted: phone.encrypted,
        owner_phone_hash: phone.hash,
        status: "published",
        view_count: Math.round(5 + random() * 1200),
        slug: `${kind}-${listingType}-${area.name_en}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        published_at: publishedAt,
        commission_payer_type: byAgent ? "agent" : "owner",
        commission_terms_version: COMMISSION_TERMS_VERSION,
        commission_rate: 0.01,
        commission_terms_accepted_at: publishedAt,
      })
      .returning(["id", "currency"]);
      await syncListings(knex, [rows[0].id]);
      return rows;
    });
    ids.push(row.id);
    await knex("price_history").insert({ property_id: row.id, price, currency: row.currency, changed_by: owner });

    const sets = photoSets.get(KIND_TYPE[kind]);
    if (sets?.length) {
      const set = sets[Math.floor(random() * sets.length)]!;
      await knex("property_images").insert(
        set.map((p, order) => ({ property_id: row.id, url: p.url, thumbnail_url: p.thumbnail_url, width: p.width, height: p.height, order_index: order })),
      );
    }
  }
  return ids;
}
