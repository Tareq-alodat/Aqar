import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { hasContactDetails } from "../../../../app/modules/listings/shared";
import { LocalDiskStorage } from "../../../kernel";
import { allowedRentPeriods, hasField, typeConfig } from "../../../../app/modules/listings/shared";
import { AR_BATHROOM, AR_BEDROOM, arabicCount, generateListing, KIND_TYPE, loadFixture, SALE_PER_SQM, tierFor, TIERS, type Kind, type Tier } from "./fixtureListings";
import { choose, createPhotoSource, fits, REUSE_DISTANCE_M, slotQueries, type Candidate } from "./photos";

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("dev fixture (server/db/seeds/data/jo-listings.json)", () => {
  const listings = loadFixture();
  const raw = readFileSync(path.resolve("server/db/seeds/data/jo-listings.json"), "utf8");

  it("keeps only our ids, a kind, an area path and image keywords — no source ids, URLs or ad text", () => {
    expect(raw).not.toMatch(/https?:|www\.|loremflickr|picsum|\.com\b/i);
    expect(raw).not.toMatch(/\b\d{6,}\b/); // source listing ids were 8 digits
    for (const l of listings) {
      expect(Object.keys(l).sort()).toEqual(l.synthetic ? ["area", "id", "kind", "photos", "place", "synthetic"] : ["area", "id", "kind", "photos", "synthetic"]);
      expect(l.id).toMatch(l.synthetic ? /^s\d{3}$/ : /^a\d{3}$/);
      expect(Object.keys(KIND_TYPE)).toContain(l.kind);
      for (const set of l.photos) for (const k of set) expect(k).toMatch(/^[a-z]+$/);
      expect(l.area.split(" / ").length).toBeGreaterThanOrEqual(1);
    }
    expect(new Set(listings.map((l) => l.id)).size).toBe(listings.length);
  });

  it("adds between half and the full count of the CSV listings outside Amman, in all 11 other governorates", () => {
    const real = listings.filter((l) => !l.synthetic);
    const synthetic = listings.filter((l) => l.synthetic);
    expect(synthetic.length).toBeGreaterThanOrEqual(real.length / 2);
    expect(synthetic.length).toBeLessThanOrEqual(real.length);
    const govs = new Map<string, number>();
    for (const l of synthetic) govs.set(l.area.split(" / ")[0]!, (govs.get(l.area.split(" / ")[0]!) ?? 0) + 1);
    expect(govs.has("عمان")).toBe(false);
    expect(govs.size).toBe(11);
    // Roughly by population: Irbid, Zarqa, Balqa first; Tafilah last.
    const order = [...govs.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
    expect(order.slice(0, 3)).toEqual(["إربد", "الزرقاء", "البلقاء"]);
    expect(govs.get("الطفيلة")).toBe(Math.min(...govs.values()));
    // Chalets/farms in the valley, Dead Sea, Ajloun or Aqaba only.
    for (const l of synthetic.filter((x) => x.kind === "chalet" || x.kind === "farm")) {
      expect(["North Shuneh", "Deir Alla", "Dead Sea", "Ajloun", "Ishtafeena", "Aqaba", "South Beach", "Ma'in", "Souf", "Ghor Al-Safi", "Dhuleil", "Al-Khalidiya", "Rihab", "Dhiban", "Sakib", "Al-Mazar Al-Janoubi", "Busayra"]).toContain(l.place!.en);
    }
  });
});

describe("generated listing fields", () => {
  it("are deterministic for a seed", () => {
    expect(generateListing("apartment", "amman_west", { ar: "خلدا", en: "Khalda" }, rng(1))).toEqual(
      generateListing("apartment", "amman_west", { ar: "خلدا", en: "Khalda" }, rng(1)),
    );
  });

  it("price per m² falls from west Amman to rural areas", () => {
    const median = (kind: Kind, tier: Tier) => {
      const random = rng(7);
      const xs: number[] = [];
      for (let i = 0; i < 400 && xs.length < 60; i++) {
        const g = generateListing(kind, tier, { ar: "س", en: "X" }, random);
        if (g.listingType === "sale" && g.price) xs.push(g.price / g.areaSqm);
      }
      xs.sort((a, b) => a - b);
      return xs[Math.floor(xs.length / 2)]!;
    };
    for (const kind of ["apartment", "land", "house"] as const) {
      const m = TIERS.map((t) => median(kind, t));
      for (let i = 1; i < m.length; i++) expect(m[i]!, `${kind} ${TIERS[i]}`).toBeLessThan(m[i - 1]!);
    }
    for (const kind of Object.keys(SALE_PER_SQM) as Kind[]) for (const t of TIERS) expect(SALE_PER_SQM[kind][t][0]).toBeLessThan(SALE_PER_SQM[kind][t][1]);
  });

  it("has sensible rooms, sizes and type-specific fields, and text without contact details in both languages", () => {
    const random = rng(3);
    for (const kind of Object.keys(KIND_TYPE) as Kind[]) {
      for (let i = 0; i < 40; i++) {
        const g = generateListing(kind, "city", { ar: "إربد", en: "Irbid" }, random);
        expect(g.propertyType).toBe(KIND_TYPE[kind]);
        // Only what the type has (SPEC §4.1): fields, zoning, style, land area, listing and rent types.
        const cfg = typeConfig(g.propertyType);
        expect(cfg.listingTypes).toContain(g.listingType);
        if (g.rentPeriod) expect(allowedRentPeriods(g.propertyType, g.furnished), kind).toContain(g.rentPeriod);
        if (!hasField(g.propertyType, "bedrooms")) expect(g.bedrooms, kind).toBeNull();
        if (!hasField(g.propertyType, "floorNumber")) expect(g.floorNumber, kind).toBeNull();
        if (!hasField(g.propertyType, "furnished")) expect(g.furnished, kind).toBeNull();
        expect(g.landZoning !== null, kind).toBe(kind === "land");
        expect(g.landAreaSqm !== null, kind).toBe(cfg.ownPlot);
        expect(g.apartmentStyle, kind).toBe(kind === "penthouse" ? "roof" : kind === "studio" ? "studio" : null);
        expect(g.price === null).toBe(g.listingType === "exchange");
        expect(g.rentPeriod !== null).toBe(g.listingType === "rent");
        if (kind === "land") expect([g.bedrooms, g.bathrooms, g.floorNumber, g.furnished]).toEqual([null, null, null, null]);
        if (g.bedrooms) expect(g.areaSqm / g.bedrooms).toBeGreaterThanOrEqual(kind === "studio" || kind === "hotel_apartment" ? 25 : 35);
        for (const text of [g.titleAr, g.titleEn, g.descriptionAr, g.descriptionEn]) {
          expect(text.length).toBeGreaterThan(5);
          expect(hasContactDetails(text)).toBe(false);
        }
        expect(g.titleAr).toContain("إربد");
        expect(g.titleEn).toContain("Irbid");
      }
    }
  });

  it("tiers: west/middle/east Amman by neighbourhood, cities and rural places elsewhere", () => {
    expect(tierFor("عمان / عمان / عبدون")).toBe("amman_west");
    expect(tierFor("عمان / عمان / الجبيهة")).toBe("amman_mid");
    expect(tierFor("عمان / عمان / الامير حمزة")).toBe("amman_east");
    expect(tierFor("إربد / إربد", { en: "Irbid" })).toBe("city");
    expect(tierFor("المفرق", { en: "Rihab" })).toBe("rural");
    expect(tierFor("جرش")).toBe("city");
  });
});

describe("seed photos", () => {
  const c = (id: string, tags = "apartment, living room, interior"): Candidate => ({ provider: "pixabay", id, imageUrl: `https://img/${id}.jpg`, pageUrl: `https://page/${id}`, author: "a", license: "Pixabay Content License", tags });

  it("skips people and off-topic or un-Jordanian scenes", () => {
    expect(fits("modern apartment living room", c("1"))).toBe(true);
    expect(fits("modern apartment living room", c("2", "woman, sofa, living room"))).toBe(false);
    expect(fits("penthouse living room", c("3", "laptop, computer, desk, plant"))).toBe(false);
    expect(fits("apartment bedroom", c("4", "bedroom, bed, pillows"))).toBe(true);
    expect(fits("stone house exterior", c("5", "house, thatched roof, cottage"))).toBe(false);
    expect(fits("empty land plot", c("6", "field, landscape, hills"))).toBe(true);
  });

  it("3–6 searches per listing, deterministic", () => {
    const sets = [["apartment", "livingroom"], ["apartment", "bedroom"], ["residential", "building"]];
    const counts = new Set<number>();
    for (let i = 0; i < 50; i++) {
      const q = slotQueries(`a${i}`, "apartment", sets);
      expect(q.length).toBeGreaterThanOrEqual(3);
      expect(q.length).toBeLessThanOrEqual(6);
      expect(q.slice(0, 3)).toEqual(["modern apartment living room", "apartment bedroom", "apartment building exterior"]);
      expect(slotQueries(`a${i}`, "apartment", sets)).toEqual(q);
      counts.add(q.length);
    }
    expect(counts.size).toBeGreaterThan(1);
  });

  it("does not reuse a photo on nearby listings while others remain; deterministic", () => {
    const pool = ["1", "2", "3"].map((id) => c(id));
    const used = new Map();
    const here = { lng: 35.9, lat: 31.95 };
    const first = choose(pool, "x:0", here, used, new Set())[0]!;
    expect(choose(pool, "x:0", here, new Map(), new Set())[0]).toEqual(first);
    used.set(first.id, [here]);
    const second = choose(pool, "y:0", { lng: 35.901, lat: 31.95 }, used, new Set())[0]!;
    expect(second.id).not.toBe(first.id);
    // All used nearby: still returns a photo (never fails).
    for (const p of pool) used.set(p.id, [here]);
    expect(choose(pool, "z:0", here, used, new Set())).toHaveLength(3);
    expect(REUSE_DISTANCE_M).toBeGreaterThan(0);
  });

  async function jpeg() {
    return sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 120, g: 140, b: 160 } } })
      .withExifMerge({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "31/1 57/1 0/1" } })
      .jpeg()
      .toBuffer();
  }

  function setup(fetchImpl: typeof fetch, pixabayKey?: string) {
    const dir = mkdtempSync(path.join(tmpdir(), "aqar-seed-photos-"));
    const uploadDir = path.join(dir, "uploads");
    const source = createPhotoSource({
      mode: "auto",
      storage: new LocalDiskStorage(uploadDir),
      uploadDir,
      cacheDir: path.join(dir, "cache"),
      pixabayKey,
      fetch: fetchImpl,
      throttleMs: { pixabay: 0, openverse: 0 },
    });
    return { dir, uploadDir, source };
  }

  const listing = { propertyId: 1, key: "a001", kind: "land", propertyType: "land" as const, photoSets: [["land", "plot"], ["field", "land"], ["empty", "lot"]], point: { lng: 35.9, lat: 31.95 } };

  it("offline: falls back to placeholders and never throws", async () => {
    const offline = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const { source } = setup(offline as unknown as typeof fetch, "k".repeat(20));
    const out = await source.forListings([listing]);
    expect(out.get(1)!.every((p) => p.url.endsWith(".svg"))).toBe(true);
    expect(out.get(1)!.length).toBe(3);
  });

  it("Pixabay failing → Openverse (CC0/PD only); downloads go through the pipeline and are cached", async () => {
    const img = await jpeg();
    const calls: string[] = [];
    const fake = vi.fn(async (url: string) => {
      calls.push(url);
      if (url.startsWith("https://pixabay.com/api/")) return new Response("{}", { status: 500 });
      if (url.startsWith("https://api.openverse.org/")) {
        expect(url).toContain("license=cc0%2Cpdm");
        return Response.json({
          results: [1, 2, 3, 4].map((n) => ({ id: `ov${n}`, title: "field landscape", url: `https://files.example/${n}.jpg`, foreign_landing_url: `https://src/${n}`, creator: "c", license: "cc0", width: 900, height: 600, filetype: "jpg", tags: [{ name: "land" }] })),
        });
      }
      return new Response(new Uint8Array(img), { status: 200 });
    });
    const { source, uploadDir } = setup(fake as unknown as typeof fetch, "k".repeat(20));
    const out = await source.forListings([listing]);
    const photos = out.get(1)!;
    // Land: its three keyword sets plus at most one extra search.
    expect(photos.length).toBeGreaterThanOrEqual(3);
    expect(photos.length).toBeLessThanOrEqual(4);
    for (const p of photos) {
      expect(p.url).toMatch(/^\/uploads\/seed\/photos\/openverse-ov\d\.webp$/);
      const file = readFileSync(path.join(uploadDir, p.url.replace("/uploads/", "")));
      const meta = await sharp(file).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.exif).toBeUndefined();
    }
    expect(calls.some((u) => u.startsWith("https://pixabay.com/api/"))).toBe(true);
    expect(source.stats.provider).toBe("openverse");
    await source.writeCredits();

    // A second seed reads searches and photos from the cache: no network at all.
    const before = calls.length;
    const again = createPhotoSource({
      mode: "auto",
      storage: new LocalDiskStorage(uploadDir),
      uploadDir,
      cacheDir: path.join(path.dirname(uploadDir), "cache"),
      fetch: fake as unknown as typeof fetch,
      throttleMs: { pixabay: 0, openverse: 0 },
    });
    expect((await again.forListings([listing])).get(1)!.map((p) => p.url)).toEqual(photos.map((p) => p.url));
    expect(calls.length).toBe(before);
    const credits = JSON.parse(readFileSync(path.join(path.dirname(uploadDir), "cache", "photo-credits.json"), "utf8")) as Array<{ license: string; source: string; author: string }>;
    expect(credits.length).toBe(photos.length);
    expect(credits.every((c) => c.license === "CC0" && c.source.startsWith("https://src/") && c.author)).toBe(true);
  }, 60_000);

  it("a listing short of photos gets them from broader searches (Pixabay, then Openverse) before any placeholder", async () => {
    const img = await jpeg();
    const fake = vi.fn(async (url: string) => {
      if (url.startsWith("https://pixabay.com/api/")) {
        // Only the broad "land" search has results; the specific ones are empty.
        const q = new URL(url).searchParams.get("q");
        return Response.json({ hits: q === "land" ? [{ id: 7, pageURL: "https://p/7", tags: "land, field", largeImageURL: "https://img/7.jpg", user: "u", imageWidth: 900, imageHeight: 600 }] : [] });
      }
      if (url.startsWith("https://api.openverse.org/")) {
        const q = new URL(url).searchParams.get("q");
        return Response.json({
          results: q === "field" ? [8, 9].map((n) => ({ id: `f${n}`, title: "field", url: `https://files.example/f${n}.jpg`, foreign_landing_url: `https://src/f${n}`, creator: "c", license: "cc0", width: 900, height: 600, filetype: "jpg", tags: [] })) : [],
        });
      }
      return new Response(new Uint8Array(img), { status: 200 });
    });
    const { source } = setup(fake as unknown as typeof fetch, "k".repeat(20));
    const photos = (await source.forListings([listing])).get(1)!;
    expect(photos).toHaveLength(3);
    expect(photos.every((p) => p.url.endsWith(".webp"))).toBe(true);
    expect(photos.map((p) => p.url.match(/(pixabay|openverse)-/)![1])).toEqual(["pixabay", "openverse", "openverse"]);
    expect(source.stats.broadSearchesUsed).toBe(1);
    expect(source.stats.listingsWithPlaceholders).toBe(0);
  }, 60_000);
});

describe("Arabic counted nouns in the generated texts (UX review 2026-12)", () => {
  it("one, two, three to ten, eleven and more", () => {
    expect(arabicCount(1, AR_BEDROOM)).toBe("غرفة نوم واحدة");
    expect(arabicCount(2, AR_BEDROOM)).toBe("غرفتا نوم");
    expect(arabicCount(3, AR_BEDROOM)).toBe("3 غرف نوم");
    expect(arabicCount(11, AR_BEDROOM)).toBe("11 غرفة نوم");
    expect(arabicCount(1, AR_BATHROOM)).toBe("حمام واحد");
    expect(arabicCount(2, AR_BATHROOM)).toBe("حمامان");
    expect(arabicCount(4, AR_BATHROOM)).toBe("4 حمامات");
    expect(arabicCount(12, AR_BATHROOM)).toBe("12 حماماً");
  });

  it("no generated description says «1 غرفة» or «و1 حمام»", () => {
    const random = rng(7);
    for (const kind of Object.keys(KIND_TYPE) as Kind[]) for (let i = 0; i < 30; i++) {
      const g = generateListing(kind, "amman_west", { ar: "خلدا", en: "Khalda" }, random);
      expect(g.titleAr, g.titleAr).not.toMatch(/(^|\s)[12] غرف/);
      expect(g.descriptionAr, g.descriptionAr).not.toMatch(/(^|\s|و)1 (غرف|حمام)/);
      expect(g.descriptionAr, g.descriptionAr).not.toMatch(/(^|\s|و)2 (غرف|حمام)/);
    }
  });
});
