import { useRouteLoaderData } from "react-router";
import type { ClientUser } from "./shared/session";
import type { PartialCompanyLegal } from "./shared/companyLegal";
import type { Locale } from "./shared/locales";
import type { Theme } from "./shared/schemas/theme";
import type { ClientFeatureFlags } from "./shared/featureFlags";

/**
 * The root loader's data (app/root.tsx `satisfies RootData`), as the kernel's hooks and layout read it. The kernel
 * declares the shape so it never imports the composition root (docs/architecture/modules.md §3.3).
 */
export interface RootData {
  locale: Locale;
  theme: Theme;
  user: ClientUser | null;
  /** The header bell: a count only. */
  unreadNotifications: number;
  /** Public by nature: footer, terms, invoices. */
  company: PartialCompanyLegal;
  /** APP_ENV=staging: demo banner, demo phones only, no calls. */
  staging: boolean;
  /** Feature flags the browser needs (SPEC §32.2): the registry entries marked `client`, resolved for this user. */
  flags: ClientFeatureFlags;
}

export function useRootData(): RootData | undefined {
  return useRouteLoaderData("root") as RootData | undefined;
}
