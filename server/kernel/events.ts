import type { Knex } from "knex";

/**
 * Domain events (docs/architecture/modules.md §3.4): a module announces that something happened and the modules
 * that care react, without the publisher importing them. Handlers run **in the publisher's transaction**, one
 * after the other in the order they were registered, so the action and everything that must follow from it
 * commit or roll back together. A handler that must refuse the action throws `DomainEventRejected(code)`; the
 * publisher maps the code to its own error and the whole transaction rolls back.
 *
 * The kernel owns the event map; handlers are registered by the composition root (like the ports in `ports.ts`).
 * Limit in-transaction handlers to what the publisher's own consistency needs.
 */

/** The events, with their payloads. */
export interface DomainEvents {
  /** A listing became `pending` (first submission or resubmission). Handlers read the area and owner from the locked row. */
  "listing.submitted": { listingId: number; listerId: number; resubmit: boolean; chosenSupervisorId: number | null };
  /**
   * A member was added to an organization (SPEC §3.1). `memberIds`: the active members now, the new one included.
   * The organization's listings held by anyone who is no longer a member (its last member was removed) move to the
   * new member.
   */
  "organization.member_added": { organizationId: number; userId: number; memberIds: number[]; actorUserId: number };
  /**
   * A member was removed (SPEC §3.1). Their listings of the organization move to `reassignTo`, an active member, or
   * stay as they are when nobody is left (`null`: the organization is dormant until a member is added).
   */
  "organization.member_removed": { organizationId: number; userId: number; reassignTo: number | null; actorUserId: number };
}
export type DomainEventName = keyof DomainEvents;

/** Events that cannot be left unhandled: emitting one with no handler registered is a start-up mistake and throws. */
const REQUIRES_HANDLER: Record<DomainEventName, boolean> = {
  "listing.submitted": true,
  "organization.member_added": true,
  "organization.member_removed": true,
};

export type EventHandler<K extends DomainEventName> = (trx: Knex.Transaction, payload: DomainEvents[K]) => Promise<void>;

/** A handler refuses the action (e.g. the lister's chosen supervisor is unavailable). `code` is the publisher's error code. */
export class DomainEventRejected extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "DomainEventRejected";
  }
}

// On `globalThis` for the same reason as the ports: the build and Vite's dev graph load their own copy of the kernel.
const HANDLERS = Symbol.for("aqar.events.handlers");
type EventStore = { [HANDLERS]?: { [K in DomainEventName]?: Array<EventHandler<K>> } };
const store = globalThis as EventStore;
const handlers = () => (store[HANDLERS] ??= {});

/**
 * Registers a handler; handlers run in registration order. Registering the same function again does nothing
 * (the composition root, the test setup and the seed may each register it in one process).
 */
export function registerEventHandler<K extends DomainEventName>(name: K, handler: EventHandler<K>): void {
  const all = handlers();
  const list = (all[name] ??= []) as Array<EventHandler<K>>;
  if (!list.includes(handler)) list.push(handler);
}

/** Runs the handlers of `name` in `trx`, in registration order, one at a time. Throws if a required event has none. */
export async function emit<K extends DomainEventName>(trx: Knex.Transaction, name: K, payload: DomainEvents[K]): Promise<void> {
  const list = (handlers()[name] ?? []) as Array<EventHandler<K>>;
  if (list.length === 0 && REQUIRES_HANDLER[name]) throw new Error(`No handler is registered for "${name}": call registerEventHandler() at start-up.`);
  for (const handler of list) await handler(trx, payload);
}
