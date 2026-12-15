import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { createAreaMatcher } from "./services/areaMatchService";

/**
 * Matching typed area names (an office's Excel file, SPEC §28.9) to the area tree: Arabic or English names, the
 * governorate aliases ("العاصمة", "Capital"), spelling aliases of the seed ("Sweifiyeh"), Arabic letter variants,
 * and the reasons a row fails.
 */

let db: Knex;
const id = async (level: string, nameAr: string) => Number((await db("admin_areas").where({ country_code: "JO", level, name_ar: nameAr }).first("id")).id);

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});
afterAll(async () => {
  await db?.destroy();
});

describe("area matcher", () => {
  it("matches names, aliases and spelling variants, and says why a row doesn't match", async () => {
    const abdoun = await id("area", "عبدون");
    const sweifieh = await id("area", "الصويفية");
    const ammanGov = await id("governorate", "عمان");
    const irbidCity = await id("city", "إربد");
    const m = await createAreaMatcher(db, "JO");
    const [a, b, c, d, e, f, g] = await m.matchMany([
      { governorate: "عمان", area: "عبدون" },
      { governorate: "العاصمة", area: "Sweifiyeh" },
      { governorate: "محافظة العاصمة", area: "الصويفيه" },
      { governorate: "Capital", city: null, area: null },
      { governorate: "إربد", city: "إربد", area: null },
      { governorate: "Atlantis", area: "عبدون" },
      { governorate: "عمان", area: "حي لا يوجد" },
    ]);
    expect(a).toMatchObject({ ok: true, adminAreaId: abdoun, governorateId: ammanGov, approximate: false });
    expect(b).toMatchObject({ ok: true, adminAreaId: sweifieh });
    expect(c).toMatchObject({ ok: true, adminAreaId: sweifieh });
    expect(d).toMatchObject({ ok: true, adminAreaId: ammanGov, governorateId: ammanGov });
    expect(e).toMatchObject({ ok: true, adminAreaId: irbidCity, cityId: irbidCity });
    expect(f).toMatchObject({ ok: false, reason: "governorate_unmatched" });
    expect(g).toMatchObject({ ok: false, reason: "area_unmatched" });
    expect(m.pathOf(abdoun)?.governorateId).toBe(ammanGov);
  });
});
