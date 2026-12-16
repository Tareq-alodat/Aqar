import type { Knex } from "knex";
import { z } from "zod";
import type { PropertyType } from "../../../../app/modules/listings/shared";
import { typeConfig } from "../../../../app/modules/listings/shared";
import { toWesternDigits } from "../../../../app/kernel/shared";

/**
 * Property/unit identifiers (SPEC §2.4). Never public: callers must only
 * return these to the listing's owner/agent or to admins (CLAUDE.md rule 2).
 * Personal civil IDs are never accepted.
 */

export interface IdentifierPart {
  key: string;
  label_ar: string;
  label_en: string;
  required: boolean;
  numeric: boolean;
  /** Fixed number of digits: shorter numbers are zero-padded, longer ones refused (DLS numbers). */
  width?: number;
  /** Part of the comparison key (the DLS parcel key), in order. */
  in_key?: boolean;
  /** At least one part of the group is required (e.g. the directorate as a name or a number). */
  required_group?: string;
  /** Used when the part is left empty (the DLS neighbourhood: "000" = none). */
  default?: string;
}

/** An `identifier`-kind row of `address_fields`. */
export interface IdentifierScheme {
  key: string;
  pattern: string | null;
  strip_leading_zeros: boolean;
  parts: IdentifierPart[] | null;
  group_parts: number | null;
}

/** Single-part schemes take a string; multi-part schemes take `{ partKey: value }`. */
export type IdentifierInput = string | Record<string, string | undefined>;

export interface NormalizedIdentifier {
  /** As entered (trimmed), parts joined with "/" (key schemes: " / "). */
  value: string;
  /** Comparison key: parts normalized separately and joined with "/"; key schemes: the fixed-width key, "/apartment". */
  value_normalized: string;
  /** Key schemes: the parts as saved (numbers padded), for editing and display. */
  parts?: Record<string, string>;
}

export class IdentifierError extends Error {
  constructor(
    readonly code: "required" | "invalid" | "not_allowed",
    readonly part?: string,
  ) {
    super(part ? `${code}: ${part}` : code);
  }
}

const SEPARATOR = "/";

/** The apartment/unit part of `jo_land_parcel` applies to units in a building only (apartments, offices, shops…; SPEC §4.1). */
const isUnit = (type: PropertyType | undefined) => type !== undefined && typeConfig(type).unit;
function partApplies(part: IdentifierPart, type: PropertyType | undefined): boolean {
  return part.key !== "apartment" || isUnit(type);
}
function partRequired(part: IdentifierPart, type: PropertyType | undefined): boolean {
  return part.required || (part.key === "apartment" && isUnit(type));
}

/** Western digits, trimmed, inner whitespace collapsed. */
function clean(raw: string): string {
  return toWesternDigits(raw.normalize("NFKC")).trim().replace(/\s+/g, " ");
}

function normalizeNumeric(value: string, stripZeros: boolean): string {
  const digits = value.replace(/\s/g, "");
  if (!/^[0-9]+$/.test(digits)) throw new IdentifierError("invalid");
  return stripZeros ? digits.replace(/^0+(?=\d)/, "") : digits;
}

/**
 * Text parts (directorate, village, basin names): uppercase Latin, fold
 * Arabic letter variants that are commonly typed interchangeably
 * (أ إ آ ٱ → ا, ة → ه, ى → ي) and drop tatweel, so the same name typed two ways
 * compares equal.
 */
function normalizeText(value: string): string {
  return value
    .toUpperCase()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ـ/g, "");
}

export function normalizeIdentifier(scheme: IdentifierScheme, input: IdentifierInput, propertyType?: PropertyType): NormalizedIdentifier {
  if (!scheme.parts) {
    if (typeof input !== "string") throw new IdentifierError("invalid");
    const value = clean(input);
    if (!value) throw new IdentifierError("required");
    let normalized = value.replace(/\s/g, "").toUpperCase();
    if (scheme.strip_leading_zeros && /^[0-9]+$/.test(normalized)) normalized = normalized.replace(/^0+(?=\d)/, "");
    if (scheme.pattern && !new RegExp(scheme.pattern).test(normalized)) throw new IdentifierError("invalid");
    return { value, value_normalized: normalized };
  }

  if (typeof input === "string") throw new IdentifierError("invalid");
  if (scheme.parts.some((p) => p.in_key)) return normalizeKeyed(scheme.parts, input, propertyType);
  const values: string[] = [];
  const normalized: string[] = [];
  for (const part of scheme.parts) {
    const raw = clean(input[part.key] ?? "");
    if (!partApplies(part, propertyType)) {
      if (raw) throw new IdentifierError("not_allowed", part.key);
      continue;
    }
    if (!raw) {
      if (partRequired(part, propertyType)) throw new IdentifierError("required", part.key);
      continue;
    }
    if (raw.includes(SEPARATOR)) throw new IdentifierError("invalid", part.key);
    let norm: string;
    try {
      norm = part.numeric ? normalizeNumeric(raw, scheme.strip_leading_zeros) : normalizeText(raw);
    } catch {
      throw new IdentifierError("invalid", part.key);
    }
    values.push(raw);
    normalized.push(norm);
  }
  return { value: values.join(SEPARATOR), value_normalized: normalized.join(SEPARATOR) };
}

/**
 * A scheme whose comparison key is built from fixed-width numeric parts (SPEC §2.4, the DLS parcel key):
 * key = the `in_key` parts, zero-padded, in order; a unit's apartment number follows after "/". Names are
 * kept for display only. A required group needs one of its parts (the directorate: name or number).
 */
function normalizeKeyed(parts: IdentifierPart[], input: Record<string, string | undefined>, propertyType?: PropertyType): NormalizedIdentifier {
  const saved: Record<string, string> = {};
  const key: string[] = [];
  let unit: string | null = null;
  for (const part of parts) {
    let raw = clean(input[part.key] ?? "");
    if (!partApplies(part, propertyType)) {
      if (raw) throw new IdentifierError("not_allowed", part.key);
      continue;
    }
    if (!raw && part.default !== undefined) raw = part.default;
    if (!raw) {
      if (partRequired(part, propertyType)) throw new IdentifierError("required", part.key);
      continue;
    }
    if (raw.includes(SEPARATOR)) throw new IdentifierError("invalid", part.key);
    let value = raw;
    if (part.numeric) {
      const digits = raw.replace(/\s/g, "");
      if (!/^[0-9]+$/.test(digits)) throw new IdentifierError("invalid", part.key);
      if (part.width) {
        if (digits.length > part.width) throw new IdentifierError("invalid", part.key);
        value = digits.padStart(part.width, "0");
      } else {
        value = digits.replace(/^0+(?=\d)/, "");
      }
    }
    saved[part.key] = value;
    if (part.in_key) key.push(value);
    else if (part.key === "apartment") unit = value;
  }
  for (const group of new Set(parts.map((p) => p.required_group).filter((g): g is string => Boolean(g)))) {
    const members = parts.filter((p) => p.required_group === group);
    if (!members.some((p) => saved[p.key])) throw new IdentifierError("required", members[0]!.key);
  }
  const shown = parts.filter((p) => saved[p.key] && !(p.default !== undefined && saved[p.key] === p.default && !clean(input[p.key] ?? "")));
  return {
    value: shown.map((p) => saved[p.key]).join(" / "),
    value_normalized: key.join("") + (unit ? `${SEPARATOR}${unit}` : ""),
    parts: saved,
  };
}

/** Key shared by all units in the same building, or null if the scheme has no grouping. */
export function buildingKey(scheme: IdentifierScheme, valueNormalized: string): string | null {
  if (!scheme.group_parts) return null;
  const parts = valueNormalized.split(SEPARATOR);
  return parts.length >= scheme.group_parts ? parts.slice(0, scheme.group_parts).join(SEPARATOR) : null;
}

export interface IdentifierMatch {
  property_id: number;
  value: string;
  verified_at: Date | null;
  status: string;
}

export interface IdentifierMatches {
  /** Other listings with the same full normalized key. */
  duplicates: IdentifierMatch[];
  /** Other listings in the same building (same grouping key, different full key). Not duplicates. */
  sameBuilding: IdentifierMatch[];
}

/** Admin-only lookup for the moderation view (SPEC §9). */
export async function findIdentifierMatches(
  db: Knex,
  args: { countryCode: string; scheme: IdentifierScheme; valueNormalized: string; excludePropertyId?: number },
): Promise<IdentifierMatches> {
  const base = () =>
    db("property_identifiers as i")
      // The property's listing (one per property until OR-0c): its status says whether it is on the market.
      .join("listings as l", "l.property_id", "i.property_id")
      .select("i.property_id", "i.value", "i.verified_at", "l.status")
      .where({ "i.country_code": args.countryCode, "i.scheme": args.scheme.key, "i.needs_dls_numbers": false })
      // Other listers' drafts are not listings yet.
      .whereNot("l.status", "draft")
      .modify((q) => {
        if (args.excludePropertyId !== undefined) q.whereNot("i.property_id", args.excludePropertyId);
      })
      .orderBy("i.property_id");

  const duplicates: IdentifierMatch[] = await base().where("i.value_normalized", args.valueNormalized);

  const key = buildingKey(args.scheme, args.valueNormalized);
  const sameBuilding: IdentifierMatch[] = key
    ? await base()
        .where((q) => q.where("i.value_normalized", key).orWhereLike("i.value_normalized", `${escapeLike(key)}${SEPARATOR}%`))
        .whereNot("i.value_normalized", args.valueNormalized)
    : [];

  return { duplicates, sameBuilding };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const partSchema = z.object({
  key: z.string(),
  label_ar: z.string(),
  label_en: z.string(),
  required: z.boolean(),
  numeric: z.boolean(),
  width: z.number().int().positive().optional(),
  in_key: z.boolean().optional(),
  required_group: z.string().optional(),
  default: z.string().optional(),
});

/** Loads an identifier scheme from the catalog. */
export async function getIdentifierScheme(db: Knex, key: string): Promise<IdentifierScheme | null> {
  const row = await db("address_fields")
    .select("key", "pattern", "strip_leading_zeros", "parts", "group_parts")
    .where({ key, kind: "identifier" })
    .first();
  if (!row) return null;
  return { ...row, parts: row.parts ? z.array(partSchema).parse(row.parts) : null };
}
