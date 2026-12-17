import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import {
  canBeAssigned,
  canTakeApplication,
  findAreaAssignee,
  findAssignee,
  getStaffAccess,
  listApplicationAssignees,
  listAssignable,
  staffDirectory,
  supervisorAvailability,
} from "../../kernel";
import { resolveContactNumber } from "../listings";
import { listingsTable } from "../../db/test/listingSplit";

/**
 * The StaffDirectory port (server/kernel/ports.ts) as registered for the DB tests: each method answers exactly like
 * the moderation function it wraps, for listings and for agent applications. The registration comes from the DB
 * setup file (`server/db/test/registerWiring.ts`).
 */
let db: Knex;
let sup: number;
let supOther: number;
let owner: number;
let admin: number;
let area: number;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  sup = (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id;
  supOther = (await db("users").where({ email: "sup.regions@aqar.test" }).first("id")).id;
  owner = (await db("users").where({ email: "owner1@aqar.test" }).first("id")).id;
  admin = (await db("users").where({ email: "admin@aqar.test" }).first("id")).id;
  area = (await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first("id")).id;
});
afterAll(async () => {
  await db.destroy();
});

describe("StaffDirectory port", () => {
  it("isActiveSupervisor: an active profile only (the back-office gate)", async () => {
    const dir = staffDirectory();
    expect(await dir.isActiveSupervisor(db, sup)).toBe(true);
    expect(await dir.isActiveSupervisor(db, owner)).toBe(false);
    expect(await getStaffAccess(db, { id: sup, role: "supervisor" })).toBe("ok");
    expect(await getStaffAccess(db, { id: owner, role: "supervisor" })).toBe("forbidden");
    await db("supervisor_profiles").where({ user_id: sup }).update({ is_active: false });
    try {
      expect(await dir.isActiveSupervisor(db, sup)).toBe(false);
      expect(await getStaffAccess(db, { id: sup, role: "supervisor" })).toBe("forbidden");
    } finally {
      await db("supervisor_profiles").where({ user_id: sup }).update({ is_active: true });
    }
  });

  it("workContact: the active supervisor's work mobile, else null; resolveContactNumber uses it", async () => {
    const dir = staffDirectory();
    const profile = await db("supervisor_profiles").where({ user_id: sup }).first("work_phone_e164", "work_phone_whatsapp");
    expect(await dir.workContact(db, sup)).toEqual({ phone: profile.work_phone_e164, whatsapp: profile.work_phone_whatsapp });
    expect(await dir.workContact(db, owner)).toBeNull();
    const l = await listingsTable(db).where({ status: "published" }).first("id", "property_id", "admin_area_id", "country_code");
    expect(await resolveContactNumber(db, { id: l.id, propertyId: l.property_id, adminAreaId: l.admin_area_id, countryCode: l.country_code.trim(), assignedSupervisorId: sup })).toEqual({
      phone: profile.work_phone_e164,
      whatsapp: profile.work_phone_whatsapp,
    });
  });

  it("listing target: assignable, canTake and findAssignee answer like the moderation functions (owner and exclusions respected)", async () => {
    const dir = staffDirectory();
    const target = { kind: "listing" as const, adminAreaId: area, ownerId: owner };
    const plain = { adminAreaId: area, ownerId: owner };
    expect(await dir.assignable(db, target)).toEqual(await listAssignable(db, plain));
    expect(await dir.findAssignee(db, target)).toBe(await findAssignee(db, plain));
    expect(await dir.findAssignee(db, target, [sup])).toBe(await findAssignee(db, plain, [sup]));
    for (const id of [sup, supOther, owner]) expect(await dir.canTake(db, id, target)).toBe(await canBeAssigned(db, id, plain));
    expect(await dir.findAssignee(db, { kind: "listing", adminAreaId: null, ownerId: owner })).toBeNull();
    expect(await dir.canTake(db, owner, { ...target, ownerId: owner })).toBe(false);
  });

  it("application target: the reassign picker ignores the workload cap; findAssignee and canTake match the application functions", async () => {
    const dir = staffDirectory();
    const target = { kind: "application" as const, adminAreaId: area, applicantId: owner };
    expect(await dir.assignable(db, target)).toEqual(await listApplicationAssignees(db, area, owner));
    expect(await dir.findAssignee(db, target)).toBe(await findAreaAssignee(db, area, owner));
    expect(await dir.findAssignee(db, target, [sup])).toBe(await findAreaAssignee(db, area, owner, [sup]));
    for (const id of [sup, supOther, admin]) expect(await dir.canTake(db, id, target)).toBe(await canTakeApplication(db, id, area, owner));
  });

  it("availability: the same figures as supervisorAvailability", async () => {
    expect(await staffDirectory().availability(db, sup)).toEqual(await supervisorAvailability(db, sup));
    expect(await staffDirectory().availability(db, owner)).toEqual({ onLeave: false, leaveUntil: null, atCapacity: false, openListings: 0, maxOpenListings: 0 });
  });
});
