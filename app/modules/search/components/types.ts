import type { ListingType, RentPeriod } from "~/kernel/shared";
import type { PropertyType } from "~/modules/listings/shared";
import type { BBox } from "~/kernel/shared";

/** Client-side mirrors of the /api/v1 map payloads (server/modules/search/services/searchService.ts, areaService.ts). */

export interface AreaLevelInfo {
  level: string;
  minZoom: number;
}

export interface AreaSummary {
  id: number;
  parentId: number | null;
  level: string;
  nameAr: string;
  nameEn: string;
  bbox: BBox;
}

/** An area suggested by the location autocomplete, with its ancestors (nearest first). */
export interface AreaSuggestion extends AreaSummary {
  parents: Array<{ nameAr: string; nameEn: string }>;
  /** The query is exactly this area's name: text that names an area is a jump, not a keyword (SPEC §5.6). */
  exact: boolean;
}

/** One listing: alone, or the only matching unit of its building (then with `group_id`). */
export interface ListingPointProperties {
  id: number;
  price: number | null;
  currency: string;
  listing_type: ListingType;
  rent_period: RentPeriod | null;
  property_type: PropertyType;
  group_id?: string;
  /** Pin text, added on the client ("85K", "450/mo"). */
  label?: string;
  /** `l:<id>`: which pins get a label (pinLabels.ts). Added on the client. */
  key?: string;
  /** Listings this feature stands for (1), summed by the clusters. Added on the client. */
  units?: number;
}

/** A building with two or more matching units (SPEC §4.3, §5.4). */
export interface BuildingPointProperties {
  group_id: string;
  count: number;
  unit_types: PropertyType[];
  listing_types: ListingType[];
  min_price: number | null;
  currency: string;
  rent_period: RentPeriod | null;
  /** Pin text, added on the client ("3 شقق · من 85K"). */
  label?: string;
  /** `b:<group id>`: which pins get a label (pinLabels.ts). Added on the client. */
  key?: string;
  /** = count, summed by the clusters. Added on the client. */
  units?: number;
  /** Pin style: the listing type when all matching units share it, else neutral. Added on the client. */
  style?: ListingType | "neutral";
}

export type PointFeature = {
  type: "Feature";
  /** Listings only (buildings have no numeric id). */
  id?: number;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: ListingPointProperties | BuildingPointProperties;
};

export const isBuildingPoint = (p: PointFeature["properties"]): p is BuildingPointProperties => "count" in p;

/** Listings a feature stands for: a building's matching units, else 1. */
export const unitsOf = (f: PointFeature): number => (isBuildingPoint(f.properties) ? f.properties.count : 1);

export interface MapPoints {
  type: "FeatureCollection";
  features: PointFeature[];
}

export interface ListingCard {
  id: number;
  /** Detail URL slug (/:lang/property/{id}-{slug}); null when unknown (the page redirects). */
  slug: string | null;
  title: string;
  price: number | null;
  currency: string;
  listingType: ListingType;
  rentPeriod: RentPeriod | null;
  propertyType: PropertyType;
  areaName: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqm: number | null;
  thumbnailUrl: string | null;
  /** Publication time (ISO), for the day headers under the newest sort (SPEC §5.7). */
  publishedAt: string | null;
  /** "Price reduced" (SPEC §5.7): the latest asking-price change was a drop of 2 % or more (whole percent, ISO date). */
  priceDrop: { pct: number; at: string } | null;
  /** A building card (2+ matching units, SPEC §5.4): this card's fields are its best unit's. */
  building?: { groupId: string; count: number; unitTypes: PropertyType[]; minPrice: number | null; rentPeriod: RentPeriod | null; thumbnailUrl: string | null };
}

/** The units of a building (/api/v1/map/groups/:groupId). */
export interface BuildingUnit {
  id: number;
  slug: string | null;
  propertyType: PropertyType;
  listingType: ListingType;
  price: number | null;
  currency: string;
  rentPeriod: RentPeriod | null;
  floorNumber: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqm: number | null;
  thumbnailUrl: string | null;
}

export interface BuildingView {
  groupId: string;
  areaName: string | null;
  units: BuildingUnit[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ListingsPage {
  items: ListingCard[];
  /** Matching listings (units). */
  total: number;
  /** Cards over all pages (a building with 2+ matching units is one card). */
  cards?: number;
  page: number;
  pageSize: number;
}

export interface ViewChange {
  lng: number;
  lat: number;
  zoom: number;
  bbox: BBox;
}
