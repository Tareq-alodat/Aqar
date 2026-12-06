/**
 * The staging demo-phone rule, apart from the phone validation (`phone.ts`): the root loader imports only this, so
 * the phone metadata (libphonenumber-js) is not loaded on every page.
 */

/**
 * Demo phone range (staging and the seed): +962 79 000 0000 – +962 79 000 9999, written 079 000 XXXX.
 * Every seeded phone (supervisors, contact numbers, listers, applicants) is in it. Jordan publishes no
 * fictitious-number range, so this block is a convention, not a guarantee: staging also disables the
 * call and WhatsApp buttons (docs/deploy/staging.md).
 */
export const DEMO_PHONE_PREFIX = "+96279000";
export const DEMO_PHONE = /^\+96279000\d{4}$/;
export const isDemoPhone = (e164: string): boolean => DEMO_PHONE.test(e164);

/** Staging: only demo numbers are accepted anywhere (set once at startup on the server, from the root loader in the browser). */
let demoPhonesOnly = false;
export function setDemoPhonesOnly(on: boolean): void {
  demoPhonesOnly = on;
}
export const demoPhonesOnlyActive = (): boolean => demoPhonesOnly;
