import { currentAppEnv } from "../../kernel";
import path from "node:path";
import type { Knex } from "knex";
import { AMENITY_TAGS, type ListingStatus, type ListingType, type ReturnField } from "../../../app/kernel/shared";
import { PROPERTY_TYPE_CONFIG, type PropertyType } from "../../../app/modules/listings/shared";
import { COMMISSION_TERMS_VERSION } from "../../../app/modules/deals/shared";
import { env, requireSecrets } from "../../kernel";
import { protectPhone } from "../../kernel";
import { getIdentifierScheme, normalizeIdentifier, type IdentifierInput } from "../../modules/listings";
import { insertListing, LOCATION_PRIVACY, listingsListingCounts, propertyIdOf, refreshPendingListingRisk, runMatchCheck, separateListingIds, syncLocationGroup } from "../../modules/listings";
import { computeDisplayPoint, destination, findAdminAreaForPoint, type LngLat } from "../../modules/geo";
import { hashPassword } from "../../kernel";
import { registerEventHandler, registerListingCounts, registerStaffDirectory, staffDirectory } from "../../kernel";
import { moderationStaffDirectory, onListingSubmitted } from "../../modules/moderation";
import { fieldFingerprints, listingViewById } from "../../modules/listings";
import { LocalDiskStorage } from "../../kernel";
import { submitRegistration } from "../../modules/organizations";
import { rejectAgentApplication, requestAgentInfo } from "../../modules/organizations";
import { EncryptedDiskStorage } from "../../kernel";
import { addDays, todayIn } from "../../../app/modules/organizations/shared";
import sharp from "sharp";
import { importBoundaries } from "../../modules/geo/boundaries/importBoundaries";
import { truncateForDev } from "../../kernel";
import { KIND_KEYWORDS_BY_TYPE, realisticPoint, seedFixtureListings } from "./support/fixtureListings";
import { createPhotoSource, type PhotoMode } from "./support/photos";
import { MARKET_CODES, seedMarketListings, type MarketCode } from "./support/marketListings";

/**
 * Development data (SPEC §17). Refuses to run in production. Re-running
 * replaces all users, organizations, listings and related rows; boundaries are
 * re-imported (an upsert), and reference data from migrations is untouched.
 * Deterministic: the same data every run.
 */

/** Dev-only password for every seeded account. */
export const DEV_PASSWORD = "aqar-dev-password";

/** Reviewer reasons on the seeded moderation examples (SPEC §4.2). */
const SEED_REASONS: Partial<Record<ListingStatus, string>> = {
  returned: "الصور غير واضحة، والوصف لا يذكر الطابق. أضف صورًا أوضح للغرف وعدّل الوصف.",
  rejected: "الإعلان مكرر لعقار منشور مسبقًا.",
};
const SEED_RETURNED_FIELDS: ReturnField[] = ["photos", "description"];

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface AreaRow {
  id: number;
  name_ar: string;
  name_en: string;
  level: string;
}

interface ListingPlan {
  owner: number;
  area: AreaRow;
  propertyType: CoreType;
  type: ListingType;
  status: ListingStatus;
  point?: LngLat;
}

/** The scenario listings use five types (the fixture listings cover all of SPEC §4.1). */
type CoreType = Extract<PropertyType, "apartment" | "villa" | "house" | "land" | "shop">;

const CATEGORY_NAMES: Record<CoreType, [string, string]> = {
  apartment: ["شقة", "Apartment"],
  villa: ["فيلا", "Villa"],
  house: ["بيت", "House"],
  land: ["أرض", "Land"],
  shop: ["محل تجاري", "Shop"],
};
const TYPE_NAMES: Record<ListingType, [string, string]> = {
  sale: ["للبيع", "for sale"],
  rent: ["للإيجار", "for rent"],
  exchange: ["للبدل", "for exchange"],
};

/** Categories of the first five listings, which carry identifiers (land, duplicate villas, same-building apartments). */
const IDENTIFIER_CATEGORIES: readonly CoreType[] = ["land", "villa", "villa", "apartment", "apartment"];

/** Price ranges in JOD (rent = monthly). */
const PRICE: Record<CoreType, { sale: [number, number]; rent: [number, number] }> = {
  apartment: { sale: [55_000, 260_000], rent: [300, 1_500] },
  villa: { sale: [320_000, 1_200_000], rent: [1_500, 6_000] },
  house: { sale: [110_000, 420_000], rent: [450, 2_000] },
  land: { sale: [40_000, 850_000], rent: [200, 1_000] },
  shop: { sale: [150_000, 650_000], rent: [800, 5_000] },
};

export interface SeedOptions {
  /** Add the listings of `data/jo-listings.json` (real areas + other governorates). */
  fixtureListings: boolean;
  /** "auto": real photos (Pixabay → Openverse → placeholders); "placeholder": local SVGs only, no network. */
  photos: PhotoMode;
  /**
   * Three demo buildings in Abdoun (SPEC §4.3): 3 apartments (sale and rent, floors 1, 2 and 4), 2 offices and
   * 1 apartment. On for `npm run db:seed` and the e2e journeys; off for the database tests (stable counts).
   */
  buildings?: boolean;
  /**
   * Test markets (`SEED_MARKETS`): 1,000 synthetic listings each in Kuwait, Egypt and/or Germany, and the country is
   * switched on in this database (dev/staging data only, without the readiness checklist). Test markets not listed
   * are switched off again, so a reseed without them leaves Jordan alone.
   */
  markets?: MarketCode[];
}

/** For the database tests: the 45 scenario listings only, placeholder photos, no network. */
export const TEST_SEED: SeedOptions = { fixtureListings: false, photos: "placeholder" };

/** `npm run db:seed`: everything; photos from the network unless SEED_PHOTOS=placeholder (never inside tests). */
function defaultOptions(): SeedOptions {
  const offline = Boolean(process.env.VITEST) || env.SEED_PHOTOS === "placeholder";
  return { fixtureListings: true, photos: offline ? "placeholder" : "auto", buildings: true, markets: env.SEED_MARKETS ?? [] };
}

/** Gitignored download cache and credits (photos are never committed). */
const SEED_CACHE_DIR = path.resolve(".seed-cache");

export async function seed(knex: Knex, options: SeedOptions = defaultOptions()): Promise<void> {
  // Scripts and tests that seed without createServer: the assignment below needs the supervisor directory and the
  // listing counts (the workload cap).
  registerStaffDirectory(moderationStaffDirectory);
  registerListingCounts(listingsListingCounts);
  registerEventHandler("listing.submitted", onListingSubmitted);
  // Keyed on APP_ENV (server/kernel/appEnv.ts): staging (NODE_ENV=production, APP_ENV=staging) uses the demo seed.
  if (currentAppEnv() === "production") {
    throw new Error("Refusing to seed: APP_ENV is production. Seed data and credentials are development and staging only.");
  }
  const secrets = requireSecrets();
  const started = performance.now();
  const lap = (() => {
    let last = started;
    return (label: string) => {
      const now = performance.now();
      console.log(`  ${label}: ${((now - last) / 1000).toFixed(1)} s`);
      last = now;
    };
  })();
  const photos = createPhotoSource({
    mode: options.photos,
    storage: new LocalDiskStorage(env.UPLOAD_DIR),
    uploadDir: path.resolve(env.UPLOAD_DIR),
    cacheDir: SEED_CACHE_DIR,
    pixabayKey: env.PIXABAY_API_KEY,
    log: (line) => console.log(`  [photos] ${line}`),
  });
  const random = rng(20261126);
  // Separate stream for fields added later (amenities, photos), so earlier seed data stays the same.
  const extra = rng(20261128);
  // Separate stream for realistic city points, so the rest of the seed data stays the same.
  const pointRandom = rng(20261203);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const between = (min: number, max: number) => min + random() * (max - min);

  // Private files of the agent documents about to be truncated: removed by their exact keys (dev only).
  const oldFiles = new EncryptedDiskStorage(env.PRIVATE_UPLOAD_DIR, () => secrets.encryptionKey);
  for (const key of (await knex("agent_application_documents").pluck("storage_key")) as string[]) await oldFiles.remove(key);

  // Country legal settings (SPEC §2.1) reference users, so the cascade below empties them: kept across a reseed
  // (their history, append-only, starts again; dev and staging only).
  const legalRows = (await knex("country_legal_settings").select("*")) as Array<Record<string, unknown>>;
  // The audit log and status history are append-only; dev cleanup goes through truncateForDev.
  await truncateForDev(knex, [
    "audit_log",
    "status_history",
    "listing_indicator_snapshots",
    "notifications",
    "agent_application_documents",
    "agent_applications",
    "supervisor_leaves",
    "supervisor_scopes",
    "supervisor_profiles",
    "property_views",
    "price_history",
    "saved_properties",
    "property_images",
    "property_identifiers",
    "contact_numbers",
    "listings",
    "properties",
    // Buildings are never deleted by the app (SPEC §4.3); a dev/test reseed starts from none.
    "location_groups",
    "refresh_tokens",
    "organization_members",
    "organization_countries",
    "users",
    "organizations",
  ]);
  // A listing id is never also a property id (SPEC §40.1a, OR-0c PR 4): the truncation restarted both sequences at 1.
  await separateListingIds(knex);

  if (legalRows.length) {
    await knex("country_legal_settings").insert(legalRows.map((r) => ({ ...r, extra: JSON.stringify(r.extra ?? {}), updated_by: null })));
  }
  const report = await importBoundaries(knex, "JO");
  console.log(`Boundaries: ${JSON.stringify(report.byLevel)}, ${report.warnings.length} warnings`);

  // ── Organizations & users (SPEC §3.1: every agent is a member of an organization) ─
  const [company] = await knex("organizations")
    .insert({
      name_ar: "دار الأردن العقارية",
      name_en: "Dar Al-Urdun Real Estate",
      slug: "dar-al-urdun",
      license_number: "DEV-0001",
      is_verified: true,
      verified_at: knex.fn.now(),
    })
    .returning("id");

  const passwordHash = await hashPassword(DEV_PASSWORD);
  let phoneSeq = 0;
  // Demo range only (app/kernel/shared/phone.ts, DEMO_PHONE): 079 000 1001, 079 000 1002, … — never a real person's number.
  // Fixed blocks elsewhere: supervisors 079 000 01XX, applicants 079 000 03XX, contact numbers 079 000 90XX.
  const phone = () => `079000${1000 + ++phoneSeq}`;
  const user = async (email: string, name: string, role: "super_admin" | "supervisor" | "agent" | "owner", organizationId: number | null = null) => {
    const p = protectPhone(phone(), "JO", secrets);
    const [row] = await knex("users").insert({ email, name, role, password_hash: passwordHash, phone_encrypted: p.encrypted, phone_hash: p.hash }).returning("id");
    if (organizationId !== null) await knex("organization_members").insert({ organization_id: organizationId, user_id: row.id });
    return row.id as number;
  };
  const admin = await user("admin@aqar.test", "مدير النظام", "super_admin");
  const supervisorAmman = await user("sup.amman@aqar.test", "هند المصري", "supervisor");
  const supervisorRegions = await user("sup.regions@aqar.test", "عمر الزعبي", "supervisor");
  const agents = [
    await user("agent1@aqar.test", "سامي الخطيب", "agent", company.id),
    await user("agent2@aqar.test", "ليلى حداد", "agent", company.id),
  ];
  const owners = [
    await user("owner1@aqar.test", "أحمد العمري", "owner"),
    await user("owner2@aqar.test", "رنا يوسف", "owner"),
    await user("owner3@aqar.test", "خالد النابلسي", "owner"),
  ];

  // ── Areas ────────────────────────────────────────────────────────────────
  const areas: AreaRow[] = await knex("admin_areas").where({ country_code: "JO", is_active: true }).select("id", "name_ar", "name_en", "level");
  const findArea = (level: string, ...namesAr: string[]) => {
    const folded = namesAr.map(foldAr);
    const hit = areas.find((a) => a.level === level && folded.includes(foldAr(a.name_ar)));
    if (!hit) throw new Error(`Seed area not found: ${level} ${namesAr.join(" / ")}`);
    return hit;
  };
  const seedAreas = [
    findArea("area", "عبدون"),
    findArea("area", "خلدا"),
    findArea("area", "الصويفية"),
    findArea("area", "الجبيهة"),
    findArea("area", "دابوق"),
    findArea("area", "تلاع العلي"),
  ];
  const otherCities = [findArea("city", "إربد"), findArea("city", "الزرقاء"), findArea("city", "العقبة")];
  const amman = findArea("city", "عمان");
  const abdoun = seedAreas[0]!;

  // ── Supervisors (SPEC §3, §17): AQAR work mobiles and scopes ─────────────
  // One for Amman city; one for the other governorates (the rest of Amman governorate → super_admin queue).
  // Workload cap (SPEC §4.2 B2): new supervisors get 30; these two hold the whole seed (~150 open
  // listings in Amman), so they get 300 and new dev listings still reach them.
  await knex("supervisor_profiles").insert([
    { user_id: supervisorAmman, work_phone_e164: "+962790000101", work_phone_whatsapp: true, title_ar: "مشرفة عمّان", title_en: "Amman supervisor", max_open_listings: 300 },
    {
      user_id: supervisorRegions,
      work_phone_e164: "+962790000102",
      work_phone_whatsapp: false,
      title_ar: "مشرف المحافظات",
      title_en: "Governorates supervisor",
      max_open_listings: 300,
    },
  ]);
  const governorates = areas.filter((a) => a.level === "governorate");
  const ammanGovernorateId = (await knex("admin_areas").where({ id: amman.id }).first("parent_id")).parent_id as number;
  await knex("supervisor_scopes").insert([
    { supervisor_id: supervisorAmman, admin_area_id: amman.id, created_by: admin },
    ...governorates.filter((g) => g.id !== ammanGovernorateId).map((g) => ({ supervisor_id: supervisorRegions, admin_area_id: g.id, created_by: admin })),
  ]);

  // A supervisor on leave today (SPEC §4.2 B1), scoped to Zarqa city, with the regions supervisor as backup
  // (their scope covers Zarqa governorate). On leave, so automatic assignment below skips them.
  const supervisorOnLeave = await user("sup.leave@aqar.test", "نادر الشريف", "supervisor");
  await knex("supervisor_profiles").insert({
    user_id: supervisorOnLeave,
    work_phone_e164: "+962790000103",
    work_phone_whatsapp: true,
    title_ar: "مشرف الزرقاء",
    title_en: "Zarqa supervisor",
    max_open_listings: 30,
  });
  await knex("supervisor_scopes").insert({ supervisor_id: supervisorOnLeave, admin_area_id: otherCities[1]!.id, created_by: admin });
  const leaveToday = todayIn();
  await knex("supervisor_leaves").insert({
    supervisor_id: supervisorOnLeave,
    starts_on: leaveToday,
    ends_on: addDays(leaveToday, 6),
    backup_supervisor_id: supervisorRegions,
    created_by: admin,
    listings_moved_at: knex.fn.now(),
  });

  // ── Listing plan: 40 published, 3 pending, 2 sold ───────────────────────
  const plan: ListingPlan[] = [];
  const categories: CoreType[] = ["apartment", "apartment", "apartment", "villa", "house", "land", "shop"];
  const types: ListingType[] = ["sale", "sale", "rent", "rent", "sale", "exchange"];
  const location = (i: number) => (i < 30 ? seedAreas[i % seedAreas.length]! : i < 36 ? otherCities[i % 3]! : amman);
  for (let i = 0; i < 40; i++) {
    // Owners have 4 published + 1 pending each; agents have the rest.
    const owner = i < 12 ? owners[i % 3]! : agents[i % 2]!;
    // The first five get land-registry identifiers below, so their categories are fixed.
    const category = IDENTIFIER_CATEGORIES[i] ?? pick(categories);
    const type = i < IDENTIFIER_CATEGORIES.length ? "sale" : category === "land" ? pick<ListingType>(["sale", "sale", "exchange"]) : pick(types);
    plan.push({ owner, area: location(i), propertyType: category, type, status: "published" });
  }
  for (let i = 0; i < 3; i++) {
    plan.push({ owner: owners[i]!, area: seedAreas[i]!, propertyType: "apartment", type: "sale", status: "pending" });
  }
  // Pending listing whose pin is outside every boundary (~1 km across the border north of Ramtha, no area centroid within
  // 5 km) → location review with no area.
  plan[42]!.point = { lng: 36.0105, lat: 32.67 };
  for (let i = 0; i < 2; i++) {
    plan.push({ owner: agents[i]!, area: seedAreas[3 + i]!, propertyType: "apartment", type: "sale", status: "sold" });
  }
  // Moderation examples (milestone 7b): one returned for changes (owner1), one rejected (owner2).
  const RETURNED_AT = plan.length;
  plan.push({ owner: owners[0]!, area: seedAreas[1]!, propertyType: "apartment", type: "rent", status: "returned" });
  plan.push({ owner: owners[1]!, area: seedAreas[2]!, propertyType: "villa", type: "sale", status: "rejected" });

  // ── Insert listings ──────────────────────────────────────────────────────
  const ids: number[] = [];
  const corePhotos: Parameters<typeof photos.forListings>[0] = [];
  for (const [i, p] of plan.entries()) {
    // Neighbourhoods: anywhere in the cell; cities: around the town centre (not across the whole district).
    const point = p.point ?? (await realisticPoint(knex, { id: p.area.id, level: p.area.level, nameAr: p.area.name_ar }, p.propertyType, pointRandom, 1000 + i));
    const match = await findAdminAreaForPoint(knex, "JO", point);
    const area = match ? areas.find((a) => a.id === match.areaId) : undefined;
    // Every listing is public as an approximate area (milestone 6 decision).
    const display = computeDisplayPoint(point, LOCATION_PRIVACY.offset, random);
    const [catAr, catEn] = CATEGORY_NAMES[p.propertyType];
    const [typeAr, typeEn] = TYPE_NAMES[p.type];
    const placeAr = area?.name_ar ?? p.area.name_ar;
    const placeEn = area?.name_en ?? p.area.name_en;
    const range = p.type === "exchange" ? null : PRICE[p.propertyType][p.type === "rent" ? "rent" : "sale"];
    const price = range ? Math.round(between(range[0], range[1]) / (p.type === "rent" ? 10 : 1000)) * (p.type === "rent" ? 10 : 1000) : null;
    const isLand = p.propertyType === "land";
    const ownerPhone = protectPhone(phone(), "JO", secrets);
    const publishedAt = p.status === "published" || p.status === "sold" ? knex.raw(`now() - interval '${45 - i} days'`) : null;

    // The property and its listing in one transaction (SPEC §40.1a): the snapshot trigger's row references the listing.
    const row = await knex.transaction((knex) =>
      insertListing(knex, {
        owner_id: p.owner,
        country_code: "JO",
        admin_area_id: match?.areaId ?? null,
        title_ar: `${catAr} ${typeAr} في ${placeAr}`,
        // A few listings are Arabic-only, to exercise the display fallback.
        title_en: i % 7 === 6 ? null : `${catEn} ${typeEn} in ${placeEn}`,
        // Listing 1 has contact details written into its description, to show public masking (SPEC §8.1);
        // pending listing 40 too, flagged in the moderation queue.
        description_ar: `${catAr} ${typeAr} في ${placeAr}. بيانات تجريبية للتطوير.${i === 1 ? " للتواصل ٠٧٩٠٠٠٩٩٩٩ أو واتساب" : i === 40 ? " اتصل على 0790009998" : ""}`,
        status_reason: SEED_REASONS[p.status] ?? null,
        returned_fields: p.status === "returned" ? SEED_RETURNED_FIELDS : null,
        description_en: i % 7 === 6 ? null : `${catEn} ${typeEn} in ${placeEn}. Development sample data.`,
        property_type: p.propertyType,
        land_zoning: isLand ? pick(["residential_a", "residential_b", "residential_c", "agricultural"] as const) : null,
        listing_type: p.type,
        rent_period: p.type === "rent" ? pick(["monthly", "monthly", "yearly"]) : null,
        price,
        area_sqm: isLand ? Math.round(between(500, 5000)) : Math.round(between(80, p.propertyType === "villa" ? 900 : 350)),
        bedrooms: isLand || p.propertyType === "shop" ? null : Math.round(between(1, p.propertyType === "villa" ? 7 : 4)),
        bathrooms: isLand || p.propertyType === "shop" ? null : Math.round(between(1, p.propertyType === "villa" ? 6 : 3)),
        floors: p.propertyType === "villa" || p.propertyType === "house" ? Math.round(between(1, 3)) : null,
        floor_number: p.propertyType === "apartment" ? Math.round(between(0, 6)) : p.propertyType === "shop" ? 0 : null,
        age_years: isLand ? null : Math.round(between(0, 30)),
        parking: !isLand && random() > 0.3,
        garden: p.propertyType === "villa" || (p.propertyType === "house" && random() > 0.5),
        pool: p.propertyType === "villa" && random() > 0.5,
        elevator: p.propertyType === "apartment" && random() > 0.4,
        furnished: isLand || p.propertyType === "shop" ? null : pick(["yes", "no", "no", "partial"]),
        point: knex.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [point.lng, point.lat]),
        display_point: knex.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [display.lng, display.lat]),
        location_precision: "approximate",
        address: JSON.stringify(
          isLand
            ? {}
            : {
                street: `شارع ${pick(["الملكة رانيا", "زهران", "مكة", "الأمير حسن", "عبدالله غوشة"])}`,
                building_number: String(Math.round(between(1, 120))),
                // admin_only in Jordan (SPEC §2.3): never shown publicly.
                ...(p.propertyType === "apartment" ? { apartment_number: String(1 + Math.floor(extra() * 20)) } : {}),
              },
        ),
        amenities: isLand ? [] : AMENITY_TAGS.filter(() => extra() < 0.3),
        owner_phone_encrypted: ownerPhone.encrypted,
        owner_phone_hash: ownerPhone.hash,
        status: p.status,
        // Never-public listings have no views.
        view_count: p.status === "pending" || p.status === "returned" || p.status === "rejected" ? 0 : Math.round(between(5, 900)),
        slug: `${p.propertyType}-${p.type}-${placeEn}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        published_at: publishedAt,
        // Submitted listings accepted the commission terms (milestone 6); dated in the past so the
        // seed does not use up today's submission limit.
        commission_payer_type: agents.includes(p.owner) ? "agent" : "owner",
        // The agents' listings belong to their organization (SPEC §3.1).
        organization_id: agents.includes(p.owner) ? company.id : null,
        commission_terms_version: COMMISSION_TERMS_VERSION,
        // Jordan's default rate (no agreement), as shown before submission (SPEC §19).
        commission_rate: 0.01,
        commission_terms_accepted_at: publishedAt ?? knex.raw("now() - interval '2 days'"),
      }),
    );
    ids.push(row.id);

    // Every listing has 3–6 photos: local placeholders (tests, offline), or real photos fetched below
    // with the fixture listings' photos. (The extra() draw keeps the earlier random stream unchanged.)
    if (p.status !== "pending" && i % 4 !== 3) extra();
    {
      const count = 3 + (i % 4);
      if (options.photos === "placeholder") {
        const list = await photos.placeholders(row.id, p.propertyType, count);
        await knex("property_images").insert(
          list.map((ph, n) => ({ listing_id: row.id, property_id: row.property_id, url: ph.url, thumbnail_url: ph.thumbnailUrl, width: ph.width, height: ph.height, order_index: n })),
        );
      } else {
        corePhotos.push({ propertyId: row.id, key: `core-${i}`, kind: p.propertyType, propertyType: p.propertyType, photoSets: KIND_KEYWORDS_BY_TYPE[p.propertyType], point, count });
      }
    }

    await knex("price_history").insert({ listing_id: row.id, property_id: row.property_id, price, currency: "JOD", changed_by: p.owner });
    // A few published listings had a price drop.
    if (price !== null && p.status === "published" && i % 8 === 1) {
      const dropped = Math.round((price * 0.93) / 10) * 10;
      await knex("listings").where({ id: row.id }).update({ price: dropped });
      await knex("price_history").insert({ listing_id: row.id, property_id: row.property_id, price: dropped, currency: "JOD", changed_by: p.owner });
    }
  }

  if (corePhotos.length) {
    // Keyed by listing id (the photo source's `propertyId` is the key it was given).
    for (const [listingId, list] of await photos.forListings(corePhotos)) {
      const propertyId = (await propertyIdOf(knex, listingId))!;
      await knex("property_images").insert(
        list.map((ph, n) => ({ listing_id: listingId, property_id: propertyId, url: ph.url, thumbnail_url: ph.thumbnailUrl, width: ph.width, height: ph.height, order_index: n })),
      );
    }
  }
  lap(`${ids.length} scenario listings`);

  // ── Fixture listings: real areas (mostly Amman) and the other governorates (data/jo-listings.json) ─
  if (options.fixtureListings) {
    const fixtureIds = await seedFixtureListings(knex, { owners, agents, secrets, phone, photos });
    ids.push(...fixtureIds);
    lap(`${fixtureIds.length} fixture listings`);
  }

  // ── Test markets (SEED_MARKETS): synthetic listings in Kuwait, Egypt, Germany ─
  const markets = options.markets ?? [];
  const off = MARKET_CODES.filter((c) => !markets.includes(c));
  if (off.length) await knex("countries").whereIn("code", off).update({ is_active: false });
  for (const code of markets) {
    const marketIds = await seedMarketListings(knex, code, { owners, agents, secrets, phone, log: (line) => console.log(`  ${line}`) });
    await knex("countries").where({ code }).update({ is_active: true });
    ids.push(...marketIds);
    lap(`${marketIds.length} test listings in ${code} (country switched on in this database only)`);
  }

  // ── Demo buildings (SPEC §4.3): several units at one address, shown as one building pin ─
  if (options.buildings) {
    const b = rng(20261210);
    const base = await realisticPoint(knex, { id: abdoun.id, level: abdoun.level, nameAr: abdoun.name_ar }, "apartment", b, 9000);
    const sites = [base, destination(base, 0.9, 420), destination(base, 2.6, 650)];
    const units: Array<{ site: number; type: "apartment" | "office"; listing: ListingType; floor: number; price: number; beds: number | null; area: number }> = [
      { site: 0, type: "apartment", listing: "sale", floor: 1, price: 85_000, beds: 2, area: 110 },
      { site: 0, type: "apartment", listing: "rent", floor: 2, price: 450, beds: 3, area: 135 },
      { site: 0, type: "apartment", listing: "sale", floor: 4, price: 118_000, beds: 3, area: 150 },
      { site: 1, type: "office", listing: "rent", floor: 3, price: 600, beds: null, area: 90 },
      { site: 1, type: "office", listing: "rent", floor: 5, price: 750, beds: null, area: 120 },
      { site: 2, type: "apartment", listing: "sale", floor: 2, price: 96_000, beds: 2, area: 120 },
    ];
    for (const [n, u] of units.entries()) {
      // Within a few metres of each other: one building (the 15 m rule), whatever the parcel.
      const point = destination(sites[u.site]!, b() * 2 * Math.PI, b() * 4);
      const match = await findAdminAreaForPoint(knex, "JO", point);
      const display = computeDisplayPoint(point, LOCATION_PRIVACY.offset, b);
      const ownerId = n < 3 ? owners[n % 3]! : agents[n % 2]!;
      const nameAr = u.type === "office" ? "مكتب" : "شقة";
      const nameEn = u.type === "office" ? "Office" : "Apartment";
      const [typeAr, typeEn] = TYPE_NAMES[u.listing];
      const ownerPhone = protectPhone(phone(), "JO", secrets);
      const publishedAt = knex.raw(`now() - interval '${10 + n} hours'`);
      // The property and its listing in one transaction (SPEC §40.1a): the snapshot trigger's row references the listing.
      const row = await knex.transaction((knex) =>
        insertListing(knex, {
          owner_id: ownerId,
          country_code: "JO",
          admin_area_id: match?.areaId ?? abdoun.id,
          title_ar: `${nameAr} ${typeAr} في ${abdoun.name_ar} — الطابق ${u.floor}`,
          title_en: `${nameEn} ${typeEn} in ${abdoun.name_en} — floor ${u.floor}`,
          description_ar: `${nameAr} ${typeAr} في عمارة واحدة مع وحدات أخرى معروضة. بيانات تجريبية للتطوير.`,
          description_en: `${nameEn} ${typeEn} in a building with other listed units. Development sample data.`,
          property_type: u.type,
          listing_type: u.listing,
          rent_period: u.listing === "rent" ? (u.type === "office" ? "yearly" : "monthly") : null,
          price: u.price,
          area_sqm: u.area,
          bedrooms: u.beds,
          bathrooms: u.beds === null ? null : Math.max(1, u.beds - 1),
          floor_number: u.floor,
          age_years: 8,
          parking: true,
          elevator: true,
          furnished: u.type === "office" ? null : "no",
          point: knex.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [point.lng, point.lat]),
          display_point: knex.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [display.lng, display.lat]),
          location_precision: "approximate",
          address: JSON.stringify({ street: "شارع عبدون الرئيسي", building_number: String(30 + u.site), apartment_number: String(u.floor * 10 + 1) }),
          amenities: [],
          owner_phone_encrypted: ownerPhone.encrypted,
          owner_phone_hash: ownerPhone.hash,
          status: "published",
          view_count: 20 + n * 7,
          slug: `${u.type}-${u.listing}-abdoun-building-${u.site + 1}-floor-${u.floor}`,
          published_at: publishedAt,
          commission_payer_type: agents.includes(ownerId) ? "agent" : "owner",
          organization_id: agents.includes(ownerId) ? company.id : null,
          commission_terms_version: COMMISSION_TERMS_VERSION,
          commission_rate: 0.01,
          commission_terms_accepted_at: publishedAt,
        }),
      );
      ids.push(row.id);
      const list = await photos.placeholders(row.id, u.type, 3);
      await knex("property_images").insert(
        list.map((ph, k) => ({ listing_id: row.id, property_id: row.property_id, url: ph.url, thumbnail_url: ph.thumbnailUrl, width: ph.width, height: ph.height, order_index: k })),
      );
      await knex("price_history").insert({ listing_id: row.id, property_id: row.property_id, price: u.price, currency: "JOD", changed_by: ownerId });
    }
    lap(`${units.length} listings in 3 demo buildings`);
  }

  // ── Assignment (SPEC §4.2): every submitted listing goes to its area's supervisor ─
  for (const id of ids) {
    const row = await knex("listings as l").join("properties as p", "p.id", "l.property_id").where("l.id", id).first("p.admin_area_id", "l.owner_id");
    const to = await staffDirectory().findAssignee(knex, { kind: "listing", adminAreaId: row.admin_area_id, ownerId: row.owner_id });
    if (to !== null) await knex("listings").where({ id }).update({ assigned_supervisor_id: to, assigned_at: knex.raw("now() - interval '2 days'") });
  }

  // ── Moderation history (milestone 7b, SPEC §26) ─────────────────────────
  // Submissions (so the queue shows real waiting times: one pending listing is overdue),
  // the returned and rejected examples with their reasons, and the lister's notifications.
  const hoursAgo = (h: number) => knex.raw(`now() - interval '${Number(h)} hours'`);
  const submittedHoursAgo = [60, 20, 3];
  for (const [n, h] of submittedHoursAgo.entries()) {
    await knex("status_history").insert({ entity_type: "listing", entity_id: ids[40 + n], from_status: "draft", to_status: "pending", actor_user_id: plan[40 + n]!.owner, created_at: hoursAgo(h) });
    // The review deadline counts from here (SPEC §4.2 B3); the overdue job has not run yet.
    await knex("listings").where({ id: ids[40 + n] }).update({ review_started_at: hoursAgo(h) });
  }
  for (const [offset, status] of [
    [0, "returned"],
    [1, "rejected"],
  ] as const) {
    const id = ids[RETURNED_AT + offset]!;
    const owner = plan[RETURNED_AT + offset]!.owner;
    const row = await knex("listings").where({ id }).first("assigned_supervisor_id", "title_ar", "title_en", "owner_phone_hash");
    const reviewer = row.assigned_supervisor_id ?? admin;
    const reason = SEED_REASONS[status]!;
    await knex("status_history").insert([
      { entity_type: "listing", entity_id: id, from_status: "draft", to_status: "pending", actor_user_id: owner, created_at: hoursAgo(72) },
      { entity_type: "listing", entity_id: id, from_status: "pending", to_status: status, actor_user_id: reviewer, reason, created_at: hoursAgo(26) },
    ]);
    const after = status === "returned" ? { status, fields: SEED_RETURNED_FIELDS } : { status };
    await knex("audit_log").insert({
      actor_user_id: reviewer,
      action: `listing_${status}`,
      entity_type: "listing",
      entity_id: id,
      before: JSON.stringify({ status: "pending" }),
      after: JSON.stringify(after),
      reason,
      created_at: hoursAgo(26),
    });
    if (status === "returned") {
      // Fingerprints of the requested fields, so resubmitting checks they changed.
      const view = await listingViewById(knex, id);
      const all = fieldFingerprints(view!, row.owner_phone_hash);
      await knex("listings")
        .where({ id })
        .update({ returned_snapshot: JSON.stringify(Object.fromEntries(SEED_RETURNED_FIELDS.map((f) => [f, all[f]]))) });
    }
    await knex("notifications").insert({
      user_id: owner,
      kind: `listing_${status}`,
      entity_type: "listing",
      entity_id: id,
      data: JSON.stringify({ listingId: id, titleAr: row.title_ar, titleEn: row.title_en, reason, ...(status === "returned" ? { fields: SEED_RETURNED_FIELDS } : {}) }),
      created_at: hoursAgo(26),
    });
  }

  // ── Property identifiers: the DLS land parcel (SPEC §2.4, milestone 7d) ──
  // Identifiers and DLS checks are the property's: `ids` holds listing ids, so each goes to its listing's property.
  const propertyOf = async (listingId: number | undefined) => (await propertyIdOf(knex, listingId!))!;
  const scheme = await getIdentifierScheme(knex, "jo_land_parcel");
  if (!scheme) throw new Error("jo_land_parcel scheme missing (run migrations)");
  const addIdentifier = async (listingId: number, propertyType: PropertyType, input: IdentifierInput, verified = false) => {
    const propertyId = await propertyOf(listingId);
    const n = normalizeIdentifier(scheme, input, propertyType);
    const [row] = await knex("property_identifiers")
      .insert({
        property_id: propertyId,
        country_code: "JO",
        scheme: scheme.key,
        value: n.value,
        value_normalized: n.value_normalized,
        parts: n.parts ? JSON.stringify(n.parts) : null,
        verified_by: verified ? admin : null,
        verified_at: verified ? knex.fn.now() : null,
      })
      .returning(["id", "value_normalized"]);
    return row as { id: number; value_normalized: string };
  };
  /** A DLS check copied by hand (seed): the parcel point is placed `offsetM` from the true pin. */
  const addDlsCheck = async (listingId: number, ident: { id: number; value_normalized: string }, check: { adminPrice: number; dlsArea: number; offsetM: number }) => {
    const propertyId = await propertyOf(listingId);
    const p = (await knex.raw("SELECT ST_X(point::geometry) AS lng, ST_Y(point::geometry) AS lat FROM properties WHERE id = ?", [propertyId])).rows[0] as { lng: number; lat: number };
    const at = destination({ lng: p.lng, lat: p.lat }, Math.PI / 3, check.offsetM);
    await knex("property_identifier_dls_checks").insert({
      identifier_id: ident.id,
      property_id: propertyId,
      value_normalized: ident.value_normalized,
      admin_price_per_sqm: check.adminPrice,
      currency: "JOD",
      dls_area_sqm: check.dlsArea,
      dls_point: knex.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [at.lng, at.lat]),
      note: "بيانات تجريبية للتطوير / development sample",
      checked_by: admin,
    });
  };
  const khalda = { directorate_name: "عمان الغربية", directorate_no: "11", village_name: "خلدا", village_no: "179", basin_name: "الرونق", basin_no: "9", parcel_no: "88" };
  const umUthaina = { directorate_name: "عمان الغربية", village_name: "وادي السير", village_no: "301", basin_name: "أم أذينة", basin_no: "3", parcel_no: "123" };
  const abdounBuilding = { directorate_no: "11", village_name: "عبدون", village_no: "185", basin_name: "عبدون الشمالي", basin_no: "12", hay_no: "4", parcel_no: "456" };
  // Land, verified, with a DLS check that disagrees: the DLS area is 30 % larger and its point 400 m from the pin.
  const landArea = Number((await knex("properties").where({ id: await propertyOf(ids[0]) }).first("area_sqm")).area_sqm);
  const land = await addIdentifier(ids[0]!, "land", khalda, true);
  await addDlsCheck(ids[0]!, land, { adminPrice: 95, dlsArea: Math.round(landArea * 1.3), offsetM: 400 });
  // Duplicate: the same parcel typed with different digits and spellings; the first is verified with a clean check.
  const villa = await addIdentifier(ids[1]!, "villa", umUthaina, true);
  await addDlsCheck(ids[1]!, villa, { adminPrice: 140, dlsArea: 900, offsetM: 40 });
  await addIdentifier(ids[2]!, "villa", { ...umUthaina, directorate_name: "عمان الغربيه", village_no: "٠٣٠١", basin_no: "٠٠٣", parcel_no: "١٢٣" });
  // Same building: the same parcel key, different apartments (a hint, not a duplicate).
  await addIdentifier(ids[3]!, "apartment", { ...abdounBuilding, apartment: "4" });
  await addIdentifier(ids[4]!, "apartment", { ...abdounBuilding, apartment: "7" });
  // Pending: one in the same building, one a duplicate of apartment 4 (queue flag, skipped by bulk approve).
  await addIdentifier(ids[40]!, "apartment", { ...abdounBuilding, apartment: "9" });
  await addIdentifier(ids[41]!, "apartment", { ...abdounBuilding, apartment: "4" });
  // Saved before the DLS format (names only): kept, flagged, left out of matching.
  await knex("property_identifiers").insert({
    property_id: await propertyOf(ids[5]),
    country_code: "JO",
    scheme: scheme.key,
    value: "عمان الغربية/وادي السير/3 أم أذينة/0123",
    value_normalized: "عمان الغربيه/وادي السير/3 ام اذينه/123",
    needs_dls_numbers: true,
  });

  // ── Contact numbers (SPEC §8) ────────────────────────────────────────────
  await knex("contact_numbers").insert([
    { phone_number: "+962790009001", whatsapp: true, label: "Global default", scope: "global", created_by: admin },
    { phone_number: "+962790009002", whatsapp: true, label: "Jordan", scope: "country", country_code: "JO", created_by: admin },
    { phone_number: "+962790009003", whatsapp: false, label: "Amman", scope: "admin_area", admin_area_id: amman.id, created_by: admin },
    { phone_number: "+962790009004", whatsapp: true, label: "Abdoun", scope: "admin_area", admin_area_id: abdoun.id, created_by: admin },
    // A listing's own number is kept on its property (SPEC §40.1a).
    { phone_number: "+962790009005", whatsapp: true, label: `Listing ${ids[5]}`, scope: "property", property_id: await propertyOf(ids[5]), created_by: admin },
  ]);

  // ── Favorites ────────────────────────────────────────────────────────────
  for (const listingId of ids.slice(12, 16)) await knex("saved_properties").insert({ user_id: owners[0], listing_id: listingId, property_id: await propertyOf(listingId) });

  // ── Agent registrations and the office licence (SPEC §3, milestone 7c) ───
  await seedAgentRegistrations(knex, {
    secrets,
    companyId: company.id,
    admin,
    supervisorRegions,
    owners,
    user,
    areas: { abdoun: abdoun.id, irbid: otherCities[0]!.id, ammanGovernorate: ammanGovernorateId },
    // Dev: the seeded office's licence expires in 5 days (reminders show); tests: well ahead.
    licenseExpiresInDays: options.fixtureListings ? 5 : 120,
  });

  // An agent whose office licence expired 5 days ago: in the grace period (SPEC §3, default 15 days).
  const graceToday = todayIn();
  const [graceCompany] = await knex("organizations")
    .insert({
      name_ar: "مكتب النخبة العقاري",
      name_en: "Al-Nukhba Real Estate Office",
      slug: "al-nukhba",
      license_number: "DEV-0002",
      is_verified: true,
      verified_at: knex.fn.now(),
      kind: "company",
      commercial_registration_number: "DEV-CR-0002",
      license_expires_on: addDays(graceToday, -5),
      office_admin_area_id: otherCities[1]!.id,
      license_verified_by: admin,
      license_verified_at: knex.fn.now(),
    })
    .returning("id");
  await user("agent.grace@aqar.test", "يوسف القاسم", "agent", graceCompany.id);

  // ── Organizations' listings (SPEC §3.1): every agent listing (fixtures included) belongs to its agent's organization ─
  await knex.raw(`UPDATE listings l SET organization_id = m.organization_id
                    FROM organization_members m
                   WHERE m.user_id = l.owner_id AND m.removed_at IS NULL AND l.organization_id IS NULL
                     AND l.commission_payer_type IS DISTINCT FROM 'owner'`);

  // ── Buildings (SPEC §4.3), after the parcel identifiers: every unit with a pin joins its building (same parcel, else
  // within 15 m) and takes the building's public point ─
  {
    const groupRandom = rng(20261211);
    const unitTypes = (Object.keys(PROPERTY_TYPE_CONFIG) as PropertyType[]).filter((t) => PROPERTY_TYPE_CONFIG[t].unit);
    // In listing order (first published first), as before the split; each unit's property joins its building.
    const unitIds: number[] = await knex("listings as l")
      .join("properties as p", "p.id", "l.property_id")
      .whereNotNull("p.point")
      .whereIn("p.property_type", unitTypes)
      .orderByRaw("l.published_at NULLS LAST, l.id")
      .pluck("p.id");
    for (const id of unitIds) await syncLocationGroup(knex, id, groupRandom);
  }

  // ── Risk flags (SPEC §31): the pending listings' auto checks, as a submit would have raised them ─
  await knex.transaction((trx) => refreshPendingListingRisk(trx));
  // …and the submit's match check (OR-0c PR 6a, flag duplicate_match_check): another lister's matching property.
  await knex.transaction(async (trx) => {
    for (const id of (await trx("listings").where({ status: "pending" }).orderBy("id").pluck("id")) as number[]) await runMatchCheck(trx, id, { trigger: "submit" });
  });

  const userCount = Number((await knex("users").count<{ count: string }[]>("id as count"))[0]!.count);
  await photos.writeCredits();
  const st = photos.stats;
  console.log(
    `Seeded ${ids.length} listings, ${userCount} users in ${((performance.now() - started) / 1000).toFixed(1)} s. ` +
      `Photos: ${options.photos === "placeholder" ? "placeholders" : `${st.provider} (${st.searches} searches, ${st.searchesFromCache} cached; ${st.downloads} downloads, ${st.downloadsFromCache} cached; ${st.processed} processed)`}` +
      `; listings with placeholders: ${st.listingsWithPlaceholders}; needing broader searches: ${st.broadSearchesUsed}. Dev password for all accounts: ${DEV_PASSWORD}`,
  );
}

/**
 * Agent registrations (milestone 7c), created through the real services so routing, history,
 * audit and notifications are as in production. Documents are generated (a small PDF and
 * images) and stored encrypted under PRIVATE_UPLOAD_DIR.
 * - owner2: a company office in Abdoun, submitted → Amman supervisor;
 * - owner3: an individual office in Irbid, more information requested by the regions supervisor;
 * - owner1: an earlier registration, rejected (owner1 may apply again);
 * - new.agent@aqar.test: registered as an agent (can't list yet), office in Amman governorate
 *   outside the city → the super_admin's queue, waiting 60 h (overdue).
 */
async function seedAgentRegistrations(
  knex: Knex,
  o: {
    secrets: ReturnType<typeof requireSecrets>;
    companyId: number;
    admin: number;
    supervisorRegions: number;
    owners: number[];
    user: (email: string, name: string, role: "owner") => Promise<number>;
    areas: { abdoun: number; irbid: number; ammanGovernorate: number };
    licenseExpiresInDays: number;
  },
): Promise<boolean> {
  const today = todayIn();
  await knex("organizations").where({ id: o.companyId }).update({
    kind: "company",
    commercial_registration_number: "DEV-CR-0001",
    license_expires_on: addDays(today, o.licenseExpiresInDays),
    office_admin_area_id: o.areas.abdoun,
    license_verified_by: o.admin,
    license_verified_at: knex.fn.now(),
  });

  const deps = {
    db: knex,
    files: new EncryptedDiskStorage(env.PRIVATE_UPLOAD_DIR, () => o.secrets.encryptionKey),
    publicStorage: new LocalDiskStorage(env.UPLOAD_DIR),
    phoneSecrets: () => o.secrets,
  };
  const pdf = (label: string) => Buffer.from(`%PDF-1.4
1 0 obj << /Type /Catalog >> endobj
% ${label} ${"-".repeat(64)}
trailer << /Root 1 0 R >>
%%EOF
`);
  const scan = (color: string) => sharp({ create: { width: 900, height: 640, channels: 3, background: color } }).jpeg().toBuffer();
  const logo = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#0e7c66" } }).png().toBuffer();
  const later = addDays(today, 300);

  // owner2: company office in Abdoun (Amman supervisor).
  await submitRegistration(
    deps,
    o.owners[1]!,
    {
      applicantType: "company",
      companyNameAr: "مكتب رنا للعقارات",
      companyNameEn: "Rana Real Estate Office",
      licenseNumber: "DLS-2026-1187",
      licenseExpiresOn: later,
      commercialRegistrationNumber: "CR-55120",
      contactPhone: "+962790000301",
      phoneCountry: "JO",
      officeAreaId: o.areas.abdoun,
    },
    [
      { kind: "license", data: pdf("office licence") },
      { kind: "commercial_registration", data: await scan("#f2efe6") },
      { kind: "logo", data: logo },
    ],
  );

  // owner3: individual office in Irbid; the regions supervisor asked for a clearer licence copy.
  const irbidApp = await submitRegistration(
    deps,
    o.owners[2]!,
    {
      applicantType: "individual",
      companyNameAr: "مكتب خالد النابلسي العقاري",
      companyNameEn: null,
      licenseNumber: "DLS-2026-2290",
      licenseExpiresOn: addDays(today, 200),
      commercialRegistrationNumber: null,
      contactPhone: "+962790000302",
      phoneCountry: "JO",
      officeAreaId: o.areas.irbid,
    },
    [{ kind: "license", data: await scan("#ddd8cc") }],
  );
  await requestAgentInfo(knex, { id: o.supervisorRegions, role: "supervisor" }, irbidApp, {
    reason: "صورة الرخصة غير واضحة: أرفق نسخة واضحة تظهر فيها تاريخ الانتهاء.",
    fields: ["license_document"],
    note: null,
  });

  // owner1: an earlier registration, rejected by the super_admin.
  const rejected = await submitRegistration(
    deps,
    o.owners[0]!,
    {
      applicantType: "individual",
      companyNameAr: "مكتب أحمد العقاري",
      companyNameEn: null,
      licenseNumber: "DLS-2025-0042",
      licenseExpiresOn: addDays(today, 30),
      commercialRegistrationNumber: null,
      contactPhone: "+962790000303",
      phoneCountry: "JO",
      officeAreaId: o.areas.abdoun,
    },
    [{ kind: "license", data: pdf("expired copy") }],
  );
  await rejectAgentApplication(knex, { id: o.admin, role: "super_admin" }, rejected, { reason: "رقم الرخصة لا يطابق سجلات دائرة الأراضي والمساحة.", note: null });

  // Registered as an agent: office in Amman governorate outside the city → the super_admin's queue, overdue.
  const id = await o.user("new.agent@aqar.test", "سلمى الحسن", "owner");
  await knex("users").where({ id }).update({ agent_signup_at: knex.fn.now() });
  const waiting = await submitRegistration(
    deps,
    id,
    {
      applicantType: "company",
      companyNameAr: "شركة الأفق للوساطة العقارية",
      companyNameEn: "Al-Ofoq Real Estate Brokerage",
      licenseNumber: "DLS-2026-3305",
      licenseExpiresOn: later,
      commercialRegistrationNumber: "CR-77031",
      contactPhone: "+962790000304",
      phoneCountry: "JO",
      officeAreaId: o.areas.ammanGovernorate,
    },
    [
      { kind: "license", data: pdf("office licence") },
      { kind: "commercial_registration", data: pdf("commercial registration") },
    ],
  );
  await knex("agent_applications").where({ id: waiting }).update({ review_started_at: knex.raw("now() - interval '60 hours'"), submitted_at: knex.raw("now() - interval '60 hours'") });
  return true;
}

function foldAr(s: string) {
  return s.replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();
}
