/**
 * Compile-time flags (vite.config.ts `define`). Replaced by constants in each build, so code behind a false
 * flag is removed from that build.
 */

/** The dev quick-login panel: true in development and in the staging build, false in the production build. */
declare const __QUICK_LOGIN_PANEL__: boolean;
