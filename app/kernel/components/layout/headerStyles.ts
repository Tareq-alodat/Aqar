/**
 * Controls on the navy header (SPEC §14.7, UI-1b): white text and icons, a light tint on hover, a white focus ring.
 * Text controls and icon buttons are 44 px tall on mobile and 36 px from `md` (§14.3: never below 44 on mobile).
 */
export const headerControl =
  "inline-flex items-center justify-center rounded-aq-sm text-on-header transition-colors duration-150 hover:bg-on-header/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-on-header";

/** A text link or button in the header ("English", "Log in", "Log out", the back-office link). */
export const HEADER_TEXT_CONTROL = `${headerControl} h-11 gap-1.5 px-3 text-sm font-medium md:h-9`;

/** An icon-only button in the header (theme, notifications, office). */
export const HEADER_ICON_CONTROL = `${headerControl} size-11 md:size-9`;
