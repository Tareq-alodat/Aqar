import type { Knex } from "knex";

/**
 * Ports: what the kernel (and modules that must not import another module) need from a module that implements
 * them (docs/architecture/modules.md §3.3). The composition root registers each implementation once; using a
 * port that was never registered throws, so a missing registration fails loudly instead of answering "no".
 */

type Db = Knex | Knex.Transaction;

/** A supervisor a listing or application can go to, as listers and the reassign picker see them: name and title only (no personal data). */
export interface AssignableSupervisor {
  id: number;
  name: string;
  titleAr: string | null;
  titleEn: string | null;
}

export interface Availability {
  onLeave: boolean;
  /** Last day of the current leave (YYYY-MM-DD), when on leave. */
  leaveUntil: string | null;
  atCapacity: boolean;
  openListings: number;
  maxOpenListings: number;
}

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
