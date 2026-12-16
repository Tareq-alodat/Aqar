/**
 * The map's real size in this browser (SPEC §5.2 "Stable count"). The URL holds the view's centre and zoom, not its
 * bounds, so how much of the map a link shows depends on the screen. The server-rendered first paint has to assume a
 * size; when it guessed wrong, the count and list it rendered changed as soon as the browser searched its real view
 * (224 → 238 for the same URL). The browser remembers its map size in a cookie (two numbers, nothing personal) and
 * the next server render uses it, so the first paint answers the same view the browser will search.
 */

export const MAP_SIZE_COOKIE = "map_size";
const MAX_AGE_S = 60 * 60 * 24 * 365;
/** Sizes outside this range are not a map (a folded or hidden map on a phone) and are neither stored nor trusted. */
export const MAP_SIZE_MIN = 200;
export const MAP_SIZE_MAX = 4096;

export interface MapSize {
  width: number;
  height: number;
}

/** Map area assumed when the browser has not told us its size yet (desktop split view). */
export const DEFAULT_MAP_SIZE: MapSize = { width: 860, height: 760 };

const valid = (n: number) => Number.isInteger(n) && n >= MAP_SIZE_MIN && n <= MAP_SIZE_MAX;

/** "1280x640" → { width, height }; anything else → null. */
export function parseMapSize(value: string | null | undefined): MapSize | null {
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(value ?? "");
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  return valid(width) && valid(height) ? { width, height } : null;
}

/** The map size from a `Cookie` request header, or null when it is missing or not a usable size. */
export function mapSizeFromCookie(cookieHeader: string | null | undefined): MapSize | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== MAP_SIZE_COOKIE) continue;
    return parseMapSize(part.slice(eq + 1).trim());
  }
  return null;
}

export function mapSizeCookieValue(size: MapSize, secure: boolean): string | null {
  const width = Math.round(size.width);
  const height = Math.round(size.height);
  if (!valid(width) || !valid(height)) return null;
  return `${MAP_SIZE_COOKIE}=${width}x${height}; Path=/; Max-Age=${MAX_AGE_S}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Remembers the map's size for the next server render. Browser only; writes only when it changed. */
export function rememberMapSize(size: MapSize): void {
  if (typeof document === "undefined") return;
  const value = mapSizeCookieValue(size, location.protocol === "https:");
  if (!value) return;
  const current = mapSizeFromCookie(document.cookie);
  if (current && current.width === Math.round(size.width) && current.height === Math.round(size.height)) return;
  document.cookie = value;
}
