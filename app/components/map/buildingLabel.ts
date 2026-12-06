import type { TFunction } from "~/kernel";
import { shortPrice } from "~/kernel";
import type { ListingType, RentPeriod } from "~/kernel/shared";
import type { BuildingPointProperties } from "./types";

type PropertyType = BuildingPointProperties["unit_types"][number];

/**
 * Words for a building with several listed units (SPEC §4.3, §5.4): "3 شقق · من 85K" / "3 apartments · from 85K".
 * All apartments (incl. hotel apartments) → apartments; one other unit type → its own noun; mixed → units.
 * Arabic plural forms come from i18n (`building.count.*`, keyed by Intl.PluralRules("ar") category).
 */
export type BuildingNoun = "apartments" | "offices" | "shops" | "clinics" | "showrooms" | "units";

const NOUN: Partial<Record<PropertyType, BuildingNoun>> = {
  apartment: "apartments",
  hotel_apartment: "apartments",
  office: "offices",
  shop: "shops",
  clinic: "clinics",
  showroom: "showrooms",
};

export function buildingNoun(unitTypes: readonly PropertyType[]): BuildingNoun {
  const nouns = new Set(unitTypes.map((t) => NOUN[t] ?? "units"));
  return nouns.size === 1 ? [...nouns][0]! : "units";
}

/** "3 شقق" / "3 apartments". */
export function buildingCount(t: TFunction, count: number, unitTypes: readonly PropertyType[]): string {
  return t(`building.count.${buildingNoun(unitTypes)}`, { count });
}

/** The building pin's label: "3 شقق · من 85K"; without a price (exchange only), the count alone. */
export function buildingPinLabel(t: TFunction, count: number, unitTypes: readonly PropertyType[], minPrice: number | null, rentPeriod: RentPeriod | null): string {
  const units = buildingCount(t, count, unitTypes);
  return minPrice === null ? units : `${units} · ${t("building.from", { price: shortPrice(minPrice, rentPeriod, t) })}`;
}

/** The pin style: the listing type when every matching unit shares it, else neutral (shape and label carry the meaning). */
export const buildingStyle = (listingTypes: readonly ListingType[]): ListingType | "neutral" => (listingTypes.length === 1 ? listingTypes[0]! : "neutral");

/** "الطابق 2" / "Floor 2"; "الأرضي" / "Ground floor" for 0; null when unknown. */
export function floorLabel(t: TFunction, floor: number | null): string | null {
  if (floor === null) return null;
  return floor === 0 ? t("building.groundFloor") : t("building.floor", { floor });
}
