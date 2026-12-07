import type { Knex } from "knex";
import type { AddressFieldKind, AddressVisibility } from "../../../../app/kernel/shared";

/**
 * One active row of a country's address settings with its catalog entry (SPEC §2.3). Same shape as the listings
 * module's `CountryAddressField` (app/modules/listings/schemas/address.ts), which TypeScript checks where listings passes
 * these rows to its schema builder; geo declares its own so it imports no other module.
 */
export interface CountryAddressField {
  field_key: string;
  kind: AddressFieldKind;
  label_ar: string;
  label_en: string;
  pattern: string | null;
  position: number;
  is_required: boolean;
  visibility: AddressVisibility;
}

/** The country's active address settings (SPEC §2.3), in order: area levels, typed fields and identifier schemes. */
export async function getCountryAddressFields(db: Knex, countryCode: string): Promise<CountryAddressField[]> {
  return db("country_address_fields as c")
    .join("address_fields as f", "f.key", "c.field_key")
    .where({ "c.country_code": countryCode, "c.is_active": true })
    .orderBy("c.position")
    .select("c.field_key", "f.kind", "f.label_ar", "f.label_en", "f.pattern", "c.position", "c.is_required", "c.visibility");
}
