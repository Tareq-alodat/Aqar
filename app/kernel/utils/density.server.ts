import { densityFromCookieHeader, type BackofficeDensity } from "~/kernel/shared/schemas/density";

/** The back-office row density chosen in this browser (SPEC §14.10, UI-4); the default when unset or unknown. */
export function getBackofficeDensity(request: Request): BackofficeDensity {
  return densityFromCookieHeader(request.headers.get("Cookie"));
}
