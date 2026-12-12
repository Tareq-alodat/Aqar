import { useT } from "~/kernel/i18n/useT";

/**
 * The strip's height, 1.5rem (`h-6`). On staging the body sets `--aqar-banner-h` to it (root.tsx), and every layout
 * that fills the viewport (the page shell, the map page, the error page) subtracts the variable, so the strip never
 * pushes a full-height page into a scroll. Off staging the variable is not set and the subtraction is 0.
 */
export const STAGING_BANNER_HEIGHT = "1.5rem";
export const STAGING_BANNER_VAR = "--aqar-banner-h";

/**
 * Notice on every staging page (docs/deploy/staging.md): this is a test version with demo data, and phone numbers
 * must be demo numbers (079 000 XXXX). A thin strip in the normal flow above the header, full width: it does not
 * overlay the header (which sticks below it), whatever the width. Never rendered outside staging.
 */
export function StagingBanner() {
  const t = useT();
  return (
    <div role="note" data-staging-banner className="flex h-6 items-center justify-center bg-accent px-4 text-xs font-semibold text-on-accent">
      <p className="min-w-0 truncate">
        {t("staging.banner")}
        <span className="font-normal max-sm:hidden"> · {t("staging.phones")}</span>
      </p>
    </div>
  );
}
