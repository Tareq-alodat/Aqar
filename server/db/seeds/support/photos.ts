import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PropertyType } from "../../../../app/shared/constants";
import { Semaphore } from "../../../kernel/services/concurrency";
import { processImage } from "../../../kernel/services/imageService";
import { distanceMeters, type LngLat } from "../../../services/locationService";
import type { Storage } from "../../../kernel/services/storageService";
import { placeholderSvg } from "../../seedPlaceholders";

/**
 * Listing photos for the development seed (never used in production).
 *
 * Sources, in order:
 *  1. Pixabay API (Pixabay Content License: free commercial use, no attribution
 *     required) with PIXABAY_API_KEY — photos, horizontal, safesearch;
 *  2. Openverse API (no key) — CC0 and public-domain photographs only;
 *  3. offline or both unavailable (CI, tests): the locally generated SVG placeholders.
 * Photos are downloaded at seed time (never committed, never hotlinked) into a
 * gitignored cache (`.seed-cache/`), so re-seeding does not download again,
 * and every photo goes through the normal upload pipeline (`processImage`:
 * re-encoded to WebP, resized, metadata incl. EXIF stripped) into the storage.
 * A gitignored credits file records author, source page and licence.
 * Photos showing people are skipped where the metadata says so; a photo is
 * not reused on listings within REUSE_DISTANCE_M of each other while others remain.
 */

export type PhotoMode = "auto" | "placeholder";

export interface StoredPhoto {
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
}

export interface Candidate {
  provider: "pixabay" | "openverse";
  id: string;
  imageUrl: string;
  pageUrl: string;
  author: string;
  license: string;
  /** Tags and title from the source, for the people and relevance filters. */
  tags: string;
}

type Fetch = typeof fetch;

const USER_AGENT = "AqarDevSeed/1.0 (development seed)";
/** Download concurrency (image processing has its own limit of 2). */
export const DOWNLOAD_CONCURRENCY = 4;
const PIXABAY_INTERVAL_MS = 700; // 100 requests / 60 s
const OPENVERSE_INTERVAL_MS = 3500; // anonymous: ~20 requests / min
export const REUSE_DISTANCE_M = 5000;
const PEOPLE = /\b(people|person|persons|man|men|woman|women|girl|girls|boy|boys|child|children|kid|kids|family|couple|lady|businessman|businesswoman|model|portrait|selfie|crowd|bride|groom|baby)\b/i;

/** Scenes that do not look like Jordan (or a listing photo) at all. */
const OFF_LOCATION = /thatch|cottage|snow|winter|christmas|halloween|autumn|fall foliage|igloo|log cabin|castle|church|cathedral/i;

/** Search phrase for an image keyword set (from the fixture). */
const QUERY: Record<string, string> = {
  "apartment,livingroom": "modern apartment living room",
  "apartment,bedroom": "apartment bedroom",
  "residential,building": "apartment building exterior",
  "penthouse,livingroom": "penthouse living room",
  "rooftop,terrace": "rooftop terrace",
  "apartment,terrace": "apartment balcony terrace",
  "studio,apartment": "studio apartment interior",
  "small,apartment": "small apartment interior",
  "apartment,interior": "apartment interior",
  "villa,house,exterior": "villa exterior",
  "villa,livingroom": "luxury villa living room",
  "garden,house": "house garden",
  "house,exterior": "stone house exterior",
  "house,livingroom": "house living room",
  "house,kitchen": "house kitchen",
  "land,plot": "empty land plot",
  "field,land": "dry field land",
  "empty,lot": "empty lot",
  "office,interior": "office interior",
  "office,desk": "empty office desk",
  "office,building": "office building exterior",
  "shop,storefront": "shop storefront",
  "shop,interior": "empty retail shop interior",
  "commercial,street": "commercial street shops",
  "chalet,pool": "chalet pool",
  "chalet,livingroom": "chalet living room",
  "chalet,garden": "holiday house garden",
  "farm,house": "farm house",
  "farm,trees": "olive trees farm",
  "farm,land": "farmland",
};

/** Extra rooms (photos 4–6) per kind. */
const EXTRA: Record<string, string[]> = {
  apartment: ["apartment kitchen", "apartment bathroom", "apartment dining room"],
  penthouse: ["apartment kitchen", "city view balcony", "apartment bathroom"],
  studio: ["studio apartment kitchen"],
  villa: ["villa swimming pool", "villa kitchen", "villa bedroom"],
  house: ["house bedroom", "house bathroom"],
  land: ["olive trees field"],
  office: ["meeting room", "office reception"],
  shop: ["empty shop interior"],
  chalet: ["chalet bedroom", "outdoor swimming pool"],
  farm: ["countryside house", "farm garden"],
};

/**
 * What a photo's tags must mention to fit a search (searches are fuzzy: a
 * "living room" search also returns laptops and patterns). Checked against
 * the source's tags/title; the first matching rule applies.
 */
const RELEVANCE: Array<[RegExp, RegExp]> = [
  [/living room|dining room|interior|apartment$/, /living ?room|lounge|sofa|couch|interior|apartment|dining|furniture|home|house|flat/i],
  [/bedroom/, /bedroom|\bbed\b/i],
  [/kitchen/, /kitchen/i],
  [/bathroom/, /bathroom|\bbath\b|shower|toilet|washroom/i],
  [/pool/, /\bpool|swimming/i],
  [/garden/, /garden|yard|lawn|backyard/i],
  [/terrace|balcony/, /terrace|balcony|rooftop|roof|patio/i],
  [/office|meeting room|reception/, /office|workplace|workspace|desk|meeting|conference|reception|business/i],
  [/shop|store|retail|commercial/, /shop|store|storefront|retail|boutique|market|commercial/i],
  [/farm|olive|countryside|farmland/, /farm|olive|orchard|agricultur|countryside|rural|field|tree/i],
  [/land|field|lot|plot/, /land|field|plot|meadow|soil|landscape|\blot\b|desert|hill|terrain/i],
  [/exterior|building|villa|house/, /building|architecture|facade|house|villa|apartment|residential|home|exterior/i],
];

/** Whether a candidate fits the search (people excluded; tags must match the room or subject). */
export function fits(query: string, c: Pick<Candidate, "tags">): boolean {
  if (PEOPLE.test(c.tags) || OFF_LOCATION.test(c.tags)) return false;
  const rule = RELEVANCE.find(([q]) => q.test(query));
  return rule ? rule[1].test(c.tags) : true;
}

/** Broader searches when a listing has fewer than 3 photos (then generic ones). */
const BROAD: Record<string, string[]> = {
  apartment: ["apartment interior", "home interior", "living room", "modern kitchen"],
  penthouse: ["apartment interior", "rooftop terrace", "living room"],
  studio: ["small apartment", "home interior", "living room"],
  villa: ["villa", "luxury house", "swimming pool", "house garden"],
  house: ["house", "home interior", "living room"],
  land: ["land", "field", "landscape hills", "olive trees"],
  office: ["office", "workspace", "meeting room"],
  shop: ["store", "shop", "retail"],
  chalet: ["swimming pool", "holiday home", "garden"],
  farm: ["farm", "olive grove", "countryside"],
  commercial: ["store", "office", "shop"],
};
const GENERIC = ["real estate", "interior design", "house"];

export function queryFor(keywords: string[]): string {
  return QUERY[keywords.join(",")] ?? keywords.join(" ");
}

/** Stable 32-bit hash (FNV-1a). */
export function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** The searches of one listing: its keyword sets, then extra rooms, 3–6 in all (deterministic). */
export function slotQueries(listingKey: string, kind: string, photoSets: string[][]): string[] {
  const base = photoSets.map(queryFor);
  const all = [...base, ...(EXTRA[kind] ?? [])];
  const count = Math.min(all.length, 3 + (hash(listingKey) % 4));
  return all.slice(0, Math.max(3, count));
}

/**
 * Picks a photo from `pool` for one slot: deterministic per listing and slot;
 * skips photos already used within REUSE_DISTANCE_M, preferring unused ones;
 * falls back to the deterministic start when every photo was used nearby.
 * Returns the pool rotated so the pick comes first (the rest are fallbacks).
 */
export function choose(pool: Candidate[], key: string, point: LngLat, used: Map<string, LngLat[]>, taken: Set<string>): Candidate[] {
  if (!pool.length) return [];
  const start = hash(key) % pool.length;
  const rotated = [...pool.slice(start), ...pool.slice(0, start)];
  const near = (c: Candidate) => (used.get(c.id) ?? []).some((p) => distanceMeters(p, point) < REUSE_DISTANCE_M);
  const pick =
    rotated.find((c) => !taken.has(c.id) && !used.has(c.id)) ?? rotated.find((c) => !taken.has(c.id) && !near(c)) ?? rotated.find((c) => !taken.has(c.id)) ?? rotated[0]!;
  return [pick, ...rotated.filter((c) => c !== pick)];
}

const slug = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface PhotoSourceOptions {
  mode: PhotoMode;
  storage: Storage;
  /** UPLOAD_DIR (placeholders are written to UPLOAD_DIR/seed). */
  uploadDir: string;
  cacheDir: string;
  pixabayKey?: string | undefined;
  fetch?: Fetch;
  log?: (line: string) => void;
  /** Minimum time between API searches (tests set 0). Defaults respect the APIs' rate limits. */
  throttleMs?: { pixabay: number; openverse: number };
}

export interface PhotoStats {
  provider: "pixabay" | "openverse" | "placeholder";
  searches: number;
  searchesFromCache: number;
  downloads: number;
  downloadsFromCache: number;
  processed: number;
  placeholders: number;
  /** Listings that got placeholder photos (offline or nothing found). */
  listingsWithPlaceholders: number;
  /** Listings that needed the broader searches to reach 3 photos. */
  broadSearchesUsed: number;
}

export function createPhotoSource(o: PhotoSourceOptions) {
  const doFetch: Fetch = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  const downloads = new Semaphore(DOWNLOAD_CONCURRENCY);
  const pools = new Map<string, Candidate[]>();
  const materialized = new Map<string, Promise<StoredPhoto | null>>();
  const credits = new Map<string, Candidate>();
  const stats: PhotoStats = {
    provider: o.mode === "placeholder" ? "placeholder" : o.pixabayKey ? "pixabay" : "openverse",
    listingsWithPlaceholders: 0,
    broadSearchesUsed: 0,
    searches: 0,
    searchesFromCache: 0,
    downloads: 0,
    downloadsFromCache: 0,
    processed: 0,
    placeholders: 0,
  };
  let pixabayOk = Boolean(o.pixabayKey) && o.mode === "auto";
  let openverseOk = o.mode === "auto";
  let lastPixabay = 0;
  let lastOpenverse = 0;

  async function getJson(url: string): Promise<unknown> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await doFetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      if (res.status === 429 && attempt === 0) {
        const wait = Math.min(60, Number(res.headers.get("Retry-After")) || 30);
        log(`rate limited; waiting ${wait} s`);
        await sleep(wait * 1000);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }
    throw new Error("rate limited");
  }

  async function searchPixabay(q: string): Promise<Candidate[]> {
    const wait = lastPixabay + (o.throttleMs?.pixabay ?? PIXABAY_INTERVAL_MS) - Date.now();
    if (wait > 0) await sleep(wait);
    lastPixabay = Date.now();
    const params = new URLSearchParams({ key: o.pixabayKey!, q, image_type: "photo", orientation: "horizontal", safesearch: "true", per_page: "60" });
    const body = (await getJson(`https://pixabay.com/api/?${params}`)) as {
      hits?: Array<{ id: number; pageURL: string; tags: string; largeImageURL: string; user: string; imageWidth: number; imageHeight: number }>;
    };
    return (body.hits ?? [])
      .filter((h) => h.largeImageURL)
      .map((h) => ({ provider: "pixabay", id: `pixabay-${h.id}`, imageUrl: h.largeImageURL, pageUrl: h.pageURL, author: h.user, license: "Pixabay Content License", tags: h.tags }));
  }

  async function searchOpenverse(q: string): Promise<Candidate[]> {
    const wait = lastOpenverse + (o.throttleMs?.openverse ?? OPENVERSE_INTERVAL_MS) - Date.now();
    if (wait > 0) await sleep(wait);
    lastOpenverse = Date.now();
    const params = new URLSearchParams({ q, license: "cc0,pdm", category: "photograph", page_size: "20", mature: "false" });
    const body = (await getJson(`https://api.openverse.org/v1/images/?${params}`)) as {
      results?: Array<{ id: string; title?: string; url: string; foreign_landing_url: string; creator?: string; license: string; width?: number; height?: number; filetype?: string; tags?: Array<{ name: string }> }>;
    };
    return (body.results ?? [])
      .filter((r) => !r.filetype || ["jpg", "jpeg", "png", "webp"].includes(r.filetype.toLowerCase()))
      .filter((r) => !r.width || !r.height || (r.width >= r.height && r.width * r.height <= 40_000_000))
      .map((r) => ({
        provider: "openverse",
        id: `openverse-${r.id}`,
        imageUrl: r.url,
        pageUrl: r.foreign_landing_url,
        author: r.creator ?? "unknown",
        license: r.license === "pdm" ? "Public Domain Mark" : "CC0",
        tags: `${r.title ?? ""}, ${(r.tags ?? []).map((t) => t.name).join(", ")}`,
      }));
  }

  /** Candidates for a search from one provider (cached; filtered on load), or null when the provider failed. */
  async function poolFrom(name: "pixabay" | "openverse", q: string): Promise<Candidate[] | null> {
    if ((name === "pixabay" && !pixabayOk) || (name === "openverse" && !openverseOk)) return null;
    // v2: unfiltered results with tags (filters are applied on load, so they can change without new searches).
    const file = path.join(o.cacheDir, "search-v2", `${name}-${slug(q)}.json`);
    try {
      let found: Candidate[];
      if (existsSync(file)) {
        found = JSON.parse(await readFile(file, "utf8")) as Candidate[];
        stats.searchesFromCache++;
      } else {
        found = name === "pixabay" ? await searchPixabay(q) : await searchOpenverse(q);
        stats.searches++;
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify(found));
      }
      return found.filter((c) => fits(q, c));
    } catch (error) {
      log(`${name} search failed for "${q}" (${error instanceof Error ? error.message : "error"}); trying the next source`);
      if (name === "pixabay") pixabayOk = false;
      else openverseOk = false;
      return null;
    }
  }

  /** Candidates for a search from the first source that has any. */
  async function pool(q: string): Promise<Candidate[]> {
    const hit = pools.get(q);
    if (hit) return hit;
    for (const name of ["pixabay", "openverse"] as const) {
      const found = await poolFrom(name, q);
      if (found?.length) {
        pools.set(q, found);
        stats.provider = name;
        return found;
      }
    }
    pools.set(q, []);
    return [];
  }

  /** Downloads (or reads from the cache) one photo and stores it through the upload pipeline; null on failure. */
  function materialize(c: Candidate): Promise<StoredPhoto | null> {
    let p = materialized.get(c.id);
    if (p) return p;
    p = (async () => {
      const key = c.id.toLowerCase().replace(/[^a-z0-9_-]/g, "-");
      const metaFile = path.join(o.cacheDir, "processed", `${key}.json`);
      try {
        if (existsSync(metaFile)) {
          // Already processed and stored by an earlier seed.
          const meta = JSON.parse(await readFile(metaFile, "utf8")) as StoredPhoto;
          const full = path.join(o.uploadDir, meta.url.replace(/^\/uploads\//, ""));
          if (existsSync(full)) {
            credits.set(c.id, c);
            return meta;
          }
        }
        const rawFile = path.join(o.cacheDir, "files", key);
        let data: Buffer;
        if (existsSync(rawFile)) {
          data = await readFile(rawFile);
          stats.downloadsFromCache++;
        } else {
          data = await downloads.run(async () => {
            const res = await doFetch(c.imageUrl, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(30_000) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return Buffer.from(await res.arrayBuffer());
          });
          stats.downloads++;
          await mkdir(path.dirname(rawFile), { recursive: true });
          await writeFile(rawFile, data);
        }
        const image = await processImage(data);
        stats.processed++;
        const put = async (k: string, bytes: Buffer) => {
          try {
            return await o.storage.put(k, bytes, "image/webp");
          } catch (error) {
            // The storage never overwrites: an earlier seed already stored this exact photo.
            if ((error as NodeJS.ErrnoException).code === "EEXIST") return `/uploads/${k}`;
            throw error;
          }
        };
        const stored: StoredPhoto = {
          url: await put(`seed/photos/${key}.webp`, image.full.data),
          thumbnailUrl: await put(`seed/photos/${key}-thumb.webp`, image.thumb.data),
          width: image.full.width,
          height: image.full.height,
        };
        await mkdir(path.dirname(metaFile), { recursive: true });
        await writeFile(metaFile, JSON.stringify(stored));
        credits.set(c.id, c);
        return stored;
      } catch (error) {
        log(`photo ${c.id} skipped (${error instanceof Error ? error.message : "error"})`);
        return null;
      }
    })();
    materialized.set(c.id, p);
    return p;
  }

  async function placeholders(propertyId: number, propertyType: PropertyType, count: number): Promise<StoredPhoto[]> {
    const dir = path.resolve(o.uploadDir, "seed");
    await mkdir(dir, { recursive: true });
    const out: StoredPhoto[] = [];
    for (let n = 0; n < count; n++) {
      const file = `${propertyId}-${n + 1}.svg`;
      await writeFile(path.join(dir, file), placeholderSvg(propertyType, propertyId + n, `${propertyType} · ${propertyId} · ${n + 1}`), "utf8");
      out.push({ url: `/uploads/seed/${file}`, thumbnailUrl: `/uploads/seed/${file}`, width: 1200, height: 800 });
    }
    stats.placeholders += count;
    return out;
  }

  return {
    stats,
    placeholders,
    /**
     * Photos for many listings: searches run one after another (rate limits),
     * picks are made in listing order (deterministic), downloads run in
     * parallel (DOWNLOAD_CONCURRENCY). A listing without any real photo gets
     * placeholders, so the seed never fails.
     */
    async forListings(
      listings: Array<{ propertyId: number; key: string; kind: string; propertyType: PropertyType; photoSets: string[][]; point: LngLat; count?: number }>,
    ): Promise<Map<number, StoredPhoto[]>> {
      const result = new Map<number, StoredPhoto[]>();
      if (o.mode === "placeholder") {
        for (const l of listings) result.set(l.propertyId, await placeholders(l.propertyId, l.propertyType, l.count ?? 3 + (hash(l.key) % 3)));
        stats.listingsWithPlaceholders += listings.length;
        return result;
      }
      const plans = listings.map((l) => ({ l, queries: slotQueries(l.key, l.kind, l.photoSets) }));
      for (const q of new Set(plans.flatMap((p) => p.queries))) await pool(q);

      const used = new Map<string, LngLat[]>();
      const picks = plans.map(({ l, queries }) => {
        const taken = new Set<string>();
        const slots = queries.map((q, i) => {
          const ordered = choose(pools.get(q) ?? [], `${l.key}:${i}`, l.point, used, taken);
          if (ordered[0]) {
            taken.add(ordered[0].id);
            used.set(ordered[0].id, [...(used.get(ordered[0].id) ?? []), l.point]);
          }
          return ordered.slice(0, 4); // the pick and three fallbacks
        });
        return { l, slots };
      });

      await Promise.all(
        picks.map(async ({ l, slots }) => {
          const photos: StoredPhoto[] = [];
          const seen = new Set<string>();
          for (const options of slots) {
            for (const c of options) {
              if (seen.has(c.id)) continue;
              const stored = await materialize(c);
              if (stored) {
                photos.push(stored);
                seen.add(c.id);
                break;
              }
            }
          }
          result.set(l.propertyId, photos);
        }),
      );

      // Fewer than 3 photos: broader searches (Pixabay, then Openverse CC0/PD), in listing order (deterministic).
      for (const { l } of picks) {
        const photos = result.get(l.propertyId)!;
        if (photos.length >= 3) continue;
        stats.broadSearchesUsed++;
        const have = new Set(photos.map((p) => p.url));
        for (const q of [...(BROAD[l.kind] ?? []), ...GENERIC]) {
          for (const name of ["pixabay", "openverse"] as const) {
            if (photos.length >= 3) break;
            const found = (await poolFrom(name, q)) ?? [];
            for (const c of choose(found, `${l.key}:broad:${q}`, l.point, used, new Set())) {
              if (photos.length >= 3) break;
              const stored = await materialize(c);
              if (stored && !have.has(stored.url)) {
                photos.push(stored);
                have.add(stored.url);
                used.set(c.id, [...(used.get(c.id) ?? []), l.point]);
              }
            }
          }
          if (photos.length >= 3) break;
        }
        // Offline (or nothing found at all): placeholders, so the seed never fails.
        if (photos.length < 3) {
          stats.listingsWithPlaceholders++;
          photos.push(...(await placeholders(l.propertyId, l.propertyType, 3 - photos.length)));
        }
      }
      return result;
    },
    /** Writes the gitignored credits file (author, source page, licence) for the photos used. */
    async writeCredits(): Promise<void> {
      if (!credits.size) return;
      await mkdir(o.cacheDir, { recursive: true });
      const rows = [...credits.values()].map((c) => ({ id: c.id, provider: c.provider, author: c.author, source: c.pageUrl, license: c.license }));
      await writeFile(path.join(o.cacheDir, "photo-credits.json"), JSON.stringify(rows, null, 2) + "\n");
    },
  };
}

export type PhotoSource = ReturnType<typeof createPhotoSource>;
