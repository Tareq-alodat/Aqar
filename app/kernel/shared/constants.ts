/**
 * Value lists shared by client and server. The database enforces the same lists
 * with CHECK constraints (server/kernel/db/migrations); `server/db/constants.db.test.ts`
 * fails if they drift apart.
 */

/** SPEC §4.2 — use these exact values everywhere (CLAUDE.md rule 4). */
export const LISTING_STATUSES = ["draft", "pending", "published", "rejected", "returned", "reserved", "sold", "rented", "archived"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

/**
 * Listing types and rent periods (SPEC §4.1): kernel enums, used by the map pins, price formatting and DB checks.
 * The property taxonomy (groups, types, zoning, apartment styles) belongs to the listings module
 * (app/modules/listings/propertyTypes.ts), which re-exports these two.
 */
export const LISTING_TYPES = ["sale", "rent", "exchange"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

/**
 * Rent periods. `daily` and `weekly` are short-term rentals (the commission model, SPEC §19),
 * allowed only where the taxonomy's `shortTermRent` says so.
 */
export const RENT_PERIODS = ["daily", "weekly", "monthly", "yearly"] as const;
export type RentPeriod = (typeof RENT_PERIODS)[number];

/**
 * A rent's monthly equivalent (SPEC §5.3): the rent budget filter compares every rent per month, whatever period the
 * listing states (30 days, 52 weeks or one twelfth of a year to a month). Calendar arithmetic, not a business setting.
 */
export const RENT_MONTHLY_FACTOR: Readonly<Record<RentPeriod, number>> = { daily: 30, weekly: 52 / 12, monthly: 1, yearly: 1 / 12 };
export const monthlyRent = (price: number, period: RentPeriod): number => price * RENT_MONTHLY_FACTOR[period];

export const FURNISHED_OPTIONS = ["yes", "no", "partial"] as const;
export type Furnished = (typeof FURNISHED_OPTIONS)[number];

/**
 * The column keeps both values, but every listing is shown publicly as an
 * approximate area (milestone 6 decision, SPEC §4.3): the database only
 * accepts `approximate`, and the true pin is never public.
 */
export const LOCATION_PRECISIONS = ["exact", "approximate"] as const;
export type LocationPrecision = (typeof LOCATION_PRECISIONS)[number];

export const OFFERS_VISIBILITIES = ["public", "amounts_only", "private"] as const;
export type OffersVisibility = (typeof OFFERS_VISIBILITIES)[number];

/** SPEC §3. `super_admin` replaced `admin` (milestone 7a); `financier` is reserved for [P2]. */
export const ROLES = ["super_admin", "supervisor", "agent", "owner", "financier"] as const;
export type Role = (typeof ROLES)[number];

/** Roles that use the back office (SPEC §9). Supervisors also need an active profile. */
export const STAFF_ROLES = ["super_admin", "supervisor"] as const satisfies readonly Role[];
export type StaffRole = (typeof STAFF_ROLES)[number];
export const isStaffRole = (role: Role): role is StaffRole => (STAFF_ROLES as readonly string[]).includes(role);

export const USER_STATUSES = ["active", "suspended"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** SPEC §2.3 */
export const ADDRESS_FIELD_KINDS = ["admin_area", "text", "number", "identifier"] as const;
export type AddressFieldKind = (typeof ADDRESS_FIELD_KINDS)[number];

export const ADDRESS_VISIBILITIES = ["public", "exact_only", "admin_only"] as const;
export type AddressVisibility = (typeof ADDRESS_VISIBILITIES)[number];

/** Tenure values (SPEC §4.1, milestone 7g); a country offers a subset (`countries.tenure_options`, set with its address fields). */
export const TENURE_KINDS = ["freehold", "leasehold", "usufruct", "other"] as const;
export type TenureKind = (typeof TENURE_KINDS)[number];
/** Tenures that carry the remaining lease years. */
export const LEASE_TENURES = ["leasehold", "usufruct"] as const satisfies readonly TenureKind[];
export const SERVICE_CHARGE_PERIODS = ["monthly", "yearly"] as const;
export type ServiceChargePeriod = (typeof SERVICE_CHARGE_PERIODS)[number];

/** SPEC §2.2 */
export const BOUNDARY_SOURCES = ["osm", "generated", "manual"] as const;
export type BoundarySource = (typeof BOUNDARY_SOURCES)[number];

/** SPEC §8 */
export const CONTACT_SCOPES = ["global", "country", "admin_area", "property"] as const;
export type ContactScope = (typeof CONTACT_SCOPES)[number];

/**
 * Listers have no limit on active listings (milestone 6 decision); instead each
 * user may submit at most this many listings per rolling 24 h (default of
 * `SUBMISSIONS_PER_DAY`, SPEC §7, §13).
 */
export const DEFAULT_SUBMISSIONS_PER_DAY = 10;

/** Fixed amenity tags for `properties.amenities` (SPEC §4.1); labels in i18n `listing.amenityTags.*`. */
export const AMENITY_TAGS = [
  "air_conditioning",
  "central_heating",
  "solar_heater",
  "balcony",
  "storage",
  "maid_room",
  "security",
  "view",
  "laundry_room",
  "fireplace",
] as const;
export type AmenityTag = (typeof AMENITY_TAGS)[number];

/** Statuses whose detail page is public (SPEC §10; milestone 5 decision). `published` and `reserved` show the contact box. */
export const PUBLIC_DETAIL_STATUSES = ["published", "reserved", "sold", "rented"] as const satisfies readonly ListingStatus[];

/** Who pays the commission on a concluded deal (SPEC §19): set from the submitter's role at submission. */
export const COMMISSION_PAYER_TYPES = ["agent", "owner"] as const;
export type CommissionPayerType = (typeof COMMISSION_PAYER_TYPES)[number];

/**
 * Listings that count as a supervisor's open work (assignment tie-break, SPEC §4.2;
 * reassigned when a supervisor is deactivated or loses the area).
 */
export const OPEN_LISTING_STATUSES = ["pending", "returned", "published", "reserved"] as const satisfies readonly ListingStatus[];

/** Statuses the lister edits in the submit wizard: a draft, or a listing returned for changes (SPEC §4.2). */
export const EDITABLE_LISTING_STATUSES = ["draft", "returned"] as const satisfies readonly ListingStatus[];

/**
 * What a reviewer can ask the lister to change when returning a listing (SPEC §4.2, §9),
 * and the wizard step that holds it. Labels in i18n `moderation.fields.*`.
 */
export const RETURN_FIELDS = {
  type: "type",
  title: "details",
  description: "details",
  price: "details",
  features: "details",
  amenities: "details",
  location: "location",
  address: "location",
  identifiers: "location",
  photos: "photos",
  phone: "review",
} as const;
export type ReturnField = keyof typeof RETURN_FIELDS;
export const RETURN_FIELD_KEYS = Object.keys(RETURN_FIELDS) as [ReturnField, ...ReturnField[]];

/** Longest reject/return reason and internal reviewer note (characters). */
export const MODERATION_REASON_MAX = 1000;

/** Roles that may create listings through the submit wizard (SPEC §3, §7). */
export const LISTER_ROLES = ["owner", "agent"] as const satisfies readonly Role[];

/** Submit wizard limits (SPEC §4.4, §7). */
export const DRAFT_LIMIT = 10;
export const MAX_PHOTOS = 20;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Accepted upload formats, detected from the file's content (not its name or declared type). */
export const UPLOAD_FORMATS = ["jpeg", "png", "webp"] as const;
/** Longest edge of the stored photo and of its thumbnail (px). */
export const PHOTO_MAX_EDGE = 2000;
export const THUMB_MAX_EDGE = 400;

// ── Agent registration and office licences (SPEC §3, milestone 7c) ───────────

/** Application status values (SPEC §3): exactly these. */
export const AGENT_APPLICATION_STATUSES = ["submitted", "under_review", "info_requested", "approved", "rejected"] as const;
export type AgentApplicationStatus = (typeof AGENT_APPLICATION_STATUSES)[number];
/** Open = not decided yet (one open registration per user, one open renewal per office). */
export const OPEN_AGENT_APPLICATION_STATUSES = ["submitted", "under_review", "info_requested"] as const satisfies readonly AgentApplicationStatus[];
/** Statuses a reviewer decides on (`info_requested` waits for the applicant). */
export const DECIDABLE_AGENT_APPLICATION_STATUSES = ["submitted", "under_review"] as const satisfies readonly AgentApplicationStatus[];

/** A registration (become an agent) or a licence renewal for the agent's office. */
export const AGENT_APPLICATION_KINDS = ["registration", "renewal"] as const;
export type AgentApplicationKind = (typeof AGENT_APPLICATION_KINDS)[number];

/** A company office, or an individual agent's own office (registered as the company). */
export const APPLICANT_TYPES = ["company", "individual"] as const;
export type ApplicantType = (typeof APPLICANT_TYPES)[number];

/** Private documents: the DLS office licence, the commercial registration, anything else asked for, and the logo (public after approval). */
export const AGENT_DOCUMENT_KINDS = ["license", "commercial_registration", "other", "logo"] as const;
export type AgentDocumentKind = (typeof AGENT_DOCUMENT_KINDS)[number];
/** Most active files per kind on one application. */
export const AGENT_DOCUMENT_LIMITS: Record<AgentDocumentKind, number> = { license: 3, commercial_registration: 3, other: 3, logo: 1 };
/** Images (re-encoded) and PDF (stored as-is, encrypted, download only). */
export const AGENT_DOCUMENT_TYPES = ["image/webp", "application/pdf"] as const;
export type AgentDocumentType = (typeof AGENT_DOCUMENT_TYPES)[number];
/** Whole multipart request (several files of up to `MAX_UPLOAD_BYTES` each). */
export const AGENT_UPLOAD_REQUEST_MAX_BYTES = 45 * 1024 * 1024;
/** Registrations or renewals one user may submit per rolling 24 h. */
export const AGENT_APPLICATIONS_PER_DAY = 3;
/** Pending agent registrations and renewals are overdue after 48 h (SPEC §26). */
export const AGENT_REVIEW_DEADLINE_HOURS = 48;

/** What a reviewer can ask the applicant to change ("request more information"). */
export const AGENT_REQUEST_FIELDS = [
  "company_name",
  "applicant_type",
  "license_number",
  "license_expires_on",
  "commercial_registration_number",
  "contact_phone",
  "office_area",
  "logo",
  "license_document",
  "commercial_registration_document",
  "other_documents",
] as const;
export type AgentRequestField = (typeof AGENT_REQUEST_FIELDS)[number];
