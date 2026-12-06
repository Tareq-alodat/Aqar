/**
 * The phone kit (`~/kernel/phone`): the phone field with its "Phone country" selector. Its own entry, so the
 * phone metadata (libphonenumber-js) loads only on pages with a phone form, not with the rest of the kernel.
 */
export * from "./components/ui/PhoneField";
