import { buttonClasses, inputClasses } from "~/kernel";
import type { AreaSummary } from "~/modules/search/shared";
import type { ReturnField, TenureKind } from "~/kernel/shared";
import type { DraftView, LngLat, SubmitRequirements, WizardStep } from "~/modules/listings/schemas/listingForm";

/** A typed address field as the wizard shows it (label in the page language). */
export interface WizardField {
  key: string;
  label: string;
  required: boolean;
  visibility: "public" | "exact_only" | "admin_only";
}

/** A property identifier scheme (never public); multi-part schemes list their parts. */
export interface WizardIdentifier {
  key: string;
  label: string;
  required: boolean;
  /** `width`: fixed digits (zero-padded); `def`: used when empty; `group`: one of the group's parts is required (SPEC §2.4). */
  parts: Array<{ key: string; label: string; required: boolean; numeric: boolean; width?: number; def?: string; group?: string }> | null;
}

export interface ListerLimits {
  drafts: number;
  draftLimit: number;
  atDraftLimit: boolean;
  submittedToday: number;
  submissionsPerDay: number;
  atSubmissionLimit: boolean;
  /** Submitting is not possible now (SPEC §3): registered as an agent and not approved yet, or the office licence is past its grace period. */
  submitBlock: "agent_approval_pending" | "license_expired" | null;
  /** The agent's office licence (null for owners). */
  license: { state: "valid" | "expiring" | "grace" | "expired" | "unknown"; expiresOn: string | null; graceUntil: string | null } | null;
}

/** Loader data of /:lang/listings/:id/edit. */
export interface WizardData {
  step: WizardStep;
  draft: DraftView;
  /** `tenureOptions`: the tenure values the country offers (SPEC §4.1), in the fixed order. */
  country: { code: string; currency: string; currencyDecimals: number; center: LngLat; zoom: number; tenureOptions: TenureKind[] };
  address: WizardField[];
  identifiers: WizardIdentifier[];
  requirements: SubmitRequirements;
  jumpAreas: AreaSummary[];
  /** The location step's country field (SPEC §7): the countries the lister may pick; null = not asked. */
  countryOptions: Array<{ slug: string; nameAr: string; nameEn: string }> | null;
  /** The lister's profile phone, masked; never the number itself. */
  maskedPhone: string | null;
  limits: ListerLimits;
  /** Set when the listing was returned for changes: the reviewer's reason and the fields to change. */
  /** `match`: returned as "same property" by the match check (SPEC §40.1a); the wizard shows a fixed neutral text. */
  returned: { reason: string; fields: ReturnField[]; match: boolean } | null;
  /** `rate`: the commission rate the listing is submitted with (fraction, e.g. 0.01). */
  terms: { version: string; draft: boolean; rate: number };
  styles: { dark: string; light: string };
  /** The listing-intake steps (SPEC §7, phase 1) are on for this deployment. */
  intake: boolean;
  /** The listing assistant (SPEC §37.3, intake phase 2): null when off; else the lister's extractions left today. */
  assistant: { dailyLimit: number; remainingToday: number } | null;
}

/** Shared control styles: the UI-1a primitives' classes (theme tokens only). */
export const field = inputClasses(false);
/** A text input or select, with the error border when its value is invalid. */
export const fieldClasses = (invalid: boolean, extra?: string) => inputClasses(invalid, extra);
/** A native select next to the text inputs: the same size and border. */
export const selectField = inputClasses(false, "cursor-pointer");
export const textareaField = inputClasses(false, undefined, "area");
export const card = "rounded-2xl border border-border bg-surface p-4 sm:p-5";
/** For links that look like buttons (a real button uses `Button`). */
export const primaryButton = buttonClasses({ variant: "primary" });
export const secondaryButton = buttonClasses({ variant: "secondary" });
