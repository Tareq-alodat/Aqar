import type { Knex } from "knex";
import type { AssignableSupervisor, Availability } from "./services/scopeService";

/**
 * Ports: what the kernel (and modules that must not import another module) need from a module that implements
 * them (docs/architecture/modules.md §3.3). The composition root registers each implementation once; using a
 * port that was never registered throws, so a missing registration fails loudly instead of answering "no".
 */

type Db = Knex | Knex.Transaction;

/** What is being assigned: a listing (SPEC §4.2) or an agent application for an office (SPEC §3). */
export type AssignmentTarget =
  | { kind: "listing"; adminAreaId: number | null; ownerId: number; id?: number }
  | { kind: "application"; adminAreaId: number; applicantId: number };

/**
 * The supervisor directory (SPEC §3, §4.2, §9): who is an active supervisor, who can take a listing or an
 * application now, who it goes to, the public work contact and availability. Implemented by moderation &
 * supervisors, which owns the supervisor tables. Read-only; area scope itself stays in the kernel.
 */
export interface StaffDirectory {
  /** The user has an active supervisor profile (the back-office gate for a supervisor). */
  isActiveSupervisor(db: Db, userId: number): Promise<boolean>;
  /** The supervisor's public work mobile while their profile and account are active, else null. */
  workContact(db: Db, supervisorId: number): Promise<{ phone: string; whatsapp: boolean } | null>;
  /** Every supervisor who can take the target now (a listing: the lister's choice, cap respected; an application: the reassign picker). */
  assignable(db: Db, target: AssignmentTarget): Promise<AssignableSupervisor[]>;
  /** Whether `supervisorId` can take the target now. */
  canTake(db: Db, supervisorId: number, target: AssignmentTarget): Promise<boolean>;
  /** The supervisor the target goes to automatically, or null (the super_admin's queue). Never the owner/applicant or anyone in `exclude`. */
  findAssignee(db: Db, target: AssignmentTarget, exclude?: number[]): Promise<number | null>;
  /** A supervisor's availability now. */
  availability(db: Db, supervisorId: number): Promise<Availability>;
}

// Kept on `globalThis`: the server process can hold more than one copy of this module (the production build
// bundles the route modules, and Vite's dev server loads them in its own module graph), and all copies must see
// the one registration made in the composition root.
const STAFF_DIRECTORY = Symbol.for("aqar.ports.staffDirectory");
type PortStore = { [STAFF_DIRECTORY]?: StaffDirectory };
const store = globalThis as PortStore;

/** Registers the supervisor directory (once, in the composition root; tests and scripts register it too). */
export function registerStaffDirectory(impl: StaffDirectory): void {
  store[STAFF_DIRECTORY] = impl;
}

/** The registered supervisor directory; throws if none was registered. */
export function staffDirectory(): StaffDirectory {
  const impl = store[STAFF_DIRECTORY];
  if (!impl) throw new Error("The StaffDirectory port is not registered: call registerStaffDirectory() at start-up.");
  return impl;
}

/**
 * The user directory (docs/architecture/modules.md §3.3, milestone 7g): what the kernel's screens need about
 * accounts it does not own (the audit browser's actor names). Implemented by identity, which owns `users`. Names are
 * staff-only data: only back-office views call it.
 */
export interface UserDirectory {
  /** Display names by user id (missing ids are left out). */
  displayNames(db: Db, ids: number[]): Promise<Map<number, string>>;
  /**
   * One account's role and status (organization members, SPEC §3.1, milestone 7h), or null. `lock` takes a row lock
   * (`FOR UPDATE`) so a role change and the membership it follows from are serialized.
   */
  account(db: Db, id: number, lock?: boolean): Promise<DirectoryAccount | null>;
  /**
   * Sets a lister's role when they join (`agent`) or leave (`owner`) an organization (SPEC §3.1). The role change
   * signs them out once (the `users_revoke_sessions` trigger). Only between `owner` and `agent`.
   */
  setListerRole(trx: Knex.Transaction, id: number, role: "owner" | "agent"): Promise<void>;
  /** Active owners and agents matching a staff search (an id, part of a name or email), at most `limit` (staff views only). */
  findListers(db: Db, q: string, limit: number): Promise<DirectoryAccount[]>;
}

/** An account as the directory gives it (staff views only: the email is never public). */
export interface DirectoryAccount {
  id: number;
  name: string;
  email: string;
  role: "super_admin" | "supervisor" | "agent" | "owner" | "financier" | "compliance_officer";
  status: "active" | "suspended";
}

const USER_DIRECTORY = Symbol.for("aqar.ports.userDirectory");
type UserPortStore = { [USER_DIRECTORY]?: UserDirectory };
const userStore = globalThis as UserPortStore;

/** Registers the user directory (once, in the composition root; tests register it too). */
export function registerUserDirectory(impl: UserDirectory): void {
  userStore[USER_DIRECTORY] = impl;
}

/** The registered user directory; throws if none was registered. */
export function userDirectory(): UserDirectory {
  const impl = userStore[USER_DIRECTORY];
  if (!impl) throw new Error("The UserDirectory port is not registered: call registerUserDirectory() at start-up.");
  return impl;
}

/**
 * Listing data the geo module's address-field settings need (SPEC §2.3, milestone 7g): whether any listing of a
 * country has a value in an address field, so a field is never made more public after listers typed values under a
 * stricter promise. Implemented by listings, which owns `properties`; geo must not import listings (listings imports geo).
 */
export interface AddressValueProbe {
  /** Listings of the country with a non-empty value for `fieldKey` in `properties.address`. */
  countWithValue(db: Db, countryCode: string, fieldKey: string): Promise<number>;
}

const ADDRESS_PROBE = Symbol.for("aqar.ports.addressValueProbe");
type ProbeStore = { [ADDRESS_PROBE]?: AddressValueProbe };
const probeStore = globalThis as ProbeStore;

export function registerAddressValueProbe(impl: AddressValueProbe): void {
  probeStore[ADDRESS_PROBE] = impl;
}

export function addressValueProbe(): AddressValueProbe {
  const impl = probeStore[ADDRESS_PROBE];
  if (!impl) throw new Error("The AddressValueProbe port is not registered: call registerAddressValueProbe() at start-up.");
  return impl;
}

/**
 * Listing counts the kernel needs (OR-0c PR 1, SPEC §40.1a): a supervisor's open listings for the workload cap and the
 * assignment order (`scopeService`), and a lister's listings by status for the dev quick-login panel (SPEC §20.2).
 * Implemented by listings, which owns `listings`; the kernel imports no module, so it never names that table.
 */
export interface ListingCounts {
  /**
   * A scalar SQL subquery (integer) counting the open listings assigned to the supervisor whose id is the SQL
   * expression `supervisorSql` (a column of the caller's query, never user input). It takes two bindings, in order:
   * the open statuses (`text[]`) and a listing id left out of the count (0 = none).
   */
  openForSupervisorSql(supervisorSql: string): string;
  /** The lister's listings (`owner_id`) counted by status. */
  byStatusForOwner(db: Db, ownerId: number): Promise<Record<string, number>>;
}

const LISTING_COUNTS = Symbol.for("aqar.ports.listingCounts");
type CountsStore = { [LISTING_COUNTS]?: ListingCounts };
const countsStore = globalThis as CountsStore;

export function registerListingCounts(impl: ListingCounts): void {
  countsStore[LISTING_COUNTS] = impl;
}

export function listingCounts(): ListingCounts {
  const impl = countsStore[LISTING_COUNTS];
  if (!impl) throw new Error("The ListingCounts port is not registered: call registerListingCounts() at start-up.");
  return impl;
}
