import { useT } from "~/kernel/i18n/useT";

/**
 * Fixed notice on every staging page (docs/deploy/staging.md): this is a test version with demo data, and
 * phone numbers must be demo numbers (079 000 XXXX). Never rendered outside staging.
 */
export function StagingBanner() {
  const t = useT();
  return (
    <div role="note" className="pointer-events-none fixed inset-x-0 top-0 z-[70] flex justify-center">
      <p className="rounded-b-aq-sm bg-accent px-3 py-0.5 text-center text-xs font-semibold text-on-accent shadow-sm">
        {t("staging.banner")}
        <span className="font-normal max-sm:hidden"> · {t("staging.phones")}</span>
      </p>
    </div>
  );
}
