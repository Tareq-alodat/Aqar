import { useT } from "~/kernel/i18n/useT";
import { BRAND_LOGOS, BRAND_NAME } from "~/kernel/shared/brand";

/**
 * The platform name and logo lockups (SPEC §14; docs/design/2026-12-redesign/README.md, logo rules).
 * "Aqarest" is always Latin, never transliterated, and isolated inside Arabic text.
 */

/** The platform name inside running text: isolated for RTL, never translated by the browser. */
export function Brand() {
  return (
    <bdi dir="ltr" translate="no">
      {BRAND_NAME}
    </bdi>
  );
}

/** The wordmark: "Aqar" (700) + "est" (400), IBM Plex Sans, letter-spacing −0.015em, left to right. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span dir="ltr" translate="no" className={`font-latin tracking-[-0.015em] ${className}`}>
      <span className="font-bold">{BRAND_NAME.slice(0, 4)}</span>
      <span className="font-normal">{BRAND_NAME.slice(4)}</span>
    </span>
  );
}

/**
 * Header lockup on the white bar (the warm direction): the blue mark (its dark-theme variant in dark), the wordmark
 * in brand blue and the Arabic company name below it in muted text (no English descriptor line). Below 400 px only
 * the mark (32 px, above the 28 px minimum for the lockup rule).
 */
export function HeaderLockup() {
  const t = useT();
  return (
    <span className="flex items-center gap-2.5">
      <img src={BRAND_LOGOS.mark} alt="" aria-hidden="true" width={48} height={48} className="size-8 md:size-9 dark:hidden" />
      <img src={BRAND_LOGOS.markDarkTheme} alt="" aria-hidden="true" width={48} height={48} className="hidden size-8 md:size-9 dark:block" />
      <span className="flex flex-col items-start leading-none max-[399px]:hidden">
        <Wordmark className="text-[1.375rem] leading-none text-primary-text md:text-2xl" />
        <span lang="ar" dir="rtl" className="mt-1 font-arabic text-xs font-medium leading-none text-muted">
          {t("brand.logoCompany")}
        </span>
      </span>
    </span>
  );
}

/** Stacked, centred lockup (login, splash): mark, wordmark, Arabic company name and the English descriptor. */
export function StackedLockup() {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <img src={BRAND_LOGOS.mark} alt="" aria-hidden="true" width={48} height={48} className="size-14 dark:hidden" />
      <img src={BRAND_LOGOS.markDarkTheme} alt="" aria-hidden="true" width={48} height={48} className="hidden size-14 dark:block" />
      <Wordmark className="text-3xl leading-tight text-foreground" />
      <span className="flex flex-col items-center gap-0.5">
        <span lang="ar" dir="rtl" className="font-arabic text-sm font-medium text-muted">
          {t("brand.logoCompany")}
        </span>
        <span lang="en" dir="ltr" className="font-latin text-xs text-muted">
          {t("brand.logoDescriptor")}
        </span>
      </span>
    </div>
  );
}
