import { z } from "zod";

/**
 * Back-office row density (SPEC §14.10, UI-4): queue rows are 52 px by default, 40 px as an option. A browser
 * preference kept in a cookie so the server renders the chosen height on first paint; never in the URL, and it
 * never changes what a list shows.
 */
export const BACKOFFICE_DENSITIES = ["default", "compact"] as const;
export type BackofficeDensity = (typeof BACKOFFICE_DENSITIES)[number];
export const DEFAULT_BACKOFFICE_DENSITY: BackofficeDensity = "default";
export const BACKOFFICE_DENSITY_COOKIE = "bo_density";

export const backofficeDensitySchema = z.enum(BACKOFFICE_DENSITIES);

/** The density from a raw `Cookie` header; anything unknown or missing is the default. */
export function densityFromCookieHeader(header: string | null | undefined): BackofficeDensity {
  if (!header) return DEFAULT_BACKOFFICE_DENSITY;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== BACKOFFICE_DENSITY_COOKIE) continue;
    const parsed = backofficeDensitySchema.safeParse(part.slice(eq + 1).trim());
    return parsed.success ? parsed.data : DEFAULT_BACKOFFICE_DENSITY;
  }
  return DEFAULT_BACKOFFICE_DENSITY;
}
