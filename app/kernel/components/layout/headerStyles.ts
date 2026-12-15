/**
 * Controls on the white header (SPEC §14.7, the warm direction): ink text, blue icons, a light tint on hover, the clay
 * focus ring. Text controls and icon buttons are 44 px tall on mobile and 36 px from `md` (§14.3: never below 44 on
 * mobile).
 */
export const headerControl =
  "inline-flex items-center justify-center rounded-aq-sm text-on-header transition-colors duration-150 hover:bg-primary-tint hover:text-primary-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** A text link or button in the header ("Log in", "Log out", the back-office link). */
export const HEADER_TEXT_CONTROL = `${headerControl} h-11 gap-1.5 px-3 text-sm font-medium md:h-9`;

/** An icon-only button in the header (theme, notifications, office). */
export const HEADER_ICON_CONTROL = `${headerControl} size-11 text-primary-text md:size-9`;

/** The globe language switch: a round, outlined icon button (no language name; its label names the target). */
export const HEADER_GLOBE_CONTROL = `${headerControl} size-11 rounded-full border border-border bg-card text-primary-text md:size-9`;

/** A main-navigation link in the header; the current page is a blue pill. */
export const headerNavLink = (current: boolean) =>
  `inline-flex h-9 items-center rounded-aq-sm px-3 text-sm whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
    current ? "bg-primary font-medium text-on-primary" : "text-muted hover:bg-primary-tint hover:text-primary-text"
  }`;

/** A full-width row in the mobile menu (theme, log out): 44 px, outlined. */
export const HEADER_MENU_ACTION =
  "flex min-h-11 w-full items-center justify-center gap-2 rounded-aq-sm border border-border bg-card px-3 text-sm text-foreground transition-colors duration-150 hover:bg-primary-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
