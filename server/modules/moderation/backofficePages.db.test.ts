import { randomBytes } from "node:crypto";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type AqarServer } from "../../app/createServer";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { requireSecrets } from "../../kernel/env";
import { decrypt } from "../../kernel/services/cryptoService";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { listingsTable, propertyOfListing } from "../../db/test/listingSplit";

/**
 * Back-office pages (milestone 7a), server-rendered through the real dev
 * setup: role guards, private headers, the one-time password shown once by
 * the page action, and the must-change-password gate on pages and actions.
 */

const BASE = "http://localhost:3997";
let db: Knex;
let server: AqarServer;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  server = await createServer({
    isProduction: false,
    port: 3997,
    publicBaseUrl: BASE,
    uploadDir: "./uploads",
    db,
    authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    phoneSecrets: () => requireSecrets(),
    hmr: false,
    logRequests: false,
    limiters: {
      ...createLimiters(),
      authIp: new RateLimiterMemory({ keyPrefix: "auth_ip_test", points: 1000, duration: 60 }),
      loginEmail: new RateLimiterMemory({ keyPrefix: "login_email_test", points: 1000, duration: 60 }),
    },
  });
});

afterAll(async () => {
  await server?.close();
  await db?.destroy();
});

const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");

async function login(email: string, password = DEV_PASSWORD): Promise<string> {
  const res = await request(server.app).post("/api/v1/auth/login").set("Origin", BASE).send({ email, password });
  expect(res.status, `login ${email}`).toBe(200);
  return cookieOf(res);
}

const get = (path: string, cookie?: string) => {
  const r = request(server.app).get(path);
  return cookie ? r.set("Cookie", cookie) : r;
};
const post = (path: string, cookie: string, form: Record<string, string>) =>
  // A browser's Host matches its Origin; React Router refuses document POSTs where they differ.
  request(server.app).post(path).set("Host", new URL(BASE).host).set("Origin", BASE).set("Cookie", cookie).type("form").send(form);

describe("back-office pages", () => {
  it("visitors log in first; listers get 403; supervisors cannot manage supervisors", async () => {
    const anon = await get("/ar/backoffice");
    expect(anon.status).toBe(302);
    expect(anon.headers.location).toBe("/ar/login?next=%2Far%2Fbackoffice");
    expect((await get("/ar/backoffice", await login("owner1@aqar.test"))).status).toBe(403);
    expect((await get("/en/backoffice", await login("agent1@aqar.test"))).status).toBe(403);

    const sup = await login("sup.amman@aqar.test");
    const home = await get("/ar/backoffice", sup);
    expect(home.status).toBe(200);
    expect(home.text).toContain("إعلانات قيد المراجعة مسندة إليّ");
    // Every figure links to its list.
    for (const href of ["/ar/backoffice/listings?queue=mine", "/ar/backoffice/listings?queue=mine&amp;status=open", "/ar/backoffice/agents?queue=mine"]) {
      expect(home.text, href).toContain(`href="${href}"`);
    }
    expect(home.text).not.toContain('href="/ar/backoffice/supervisors"');
    expect((await get("/ar/backoffice/supervisors", sup)).status).toBe(403);
    // A deactivated supervisor (fresh login) is refused.
    const id = (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id;
    try {
      await db("supervisor_profiles").where({ user_id: id }).update({ is_active: false });
      expect((await get("/ar/backoffice", await login("sup.amman@aqar.test"))).status).toBe(403);
    } finally {
      await db("supervisor_profiles").where({ user_id: id }).update({ is_active: true });
    }
  });

  it("super_admin screens in both languages: private, noindex, no lister phones in the HTML", async () => {
    const admin = await login("admin@aqar.test");
    const sup = await db("users").where({ email: "sup.regions@aqar.test" }).first("id");
    const key = requireSecrets().encryptionKey;
    const listerPhones = (await listingsTable(db).pluck("owner_phone_encrypted")).map((p: string) => decrypt(p, key).slice(4));
    for (const lang of ["ar", "en"]) {
      for (const path of [`/${lang}/backoffice`, `/${lang}/backoffice/supervisors`, `/${lang}/backoffice/supervisors/new`, `/${lang}/backoffice/supervisors/${sup.id}`]) {
        const res = await get(path, admin);
        expect(res.status, path).toBe(200);
        expect(res.headers["cache-control"], path).toBe("private, no-store");
        expect(res.headers["x-robots-tag"], path).toBe("noindex");
        expect(res.text).toContain(`dir="${lang === "ar" ? "rtl" : "ltr"}"`);
        expect(res.text).not.toContain("scrypt$");
        for (const p of listerPhones) expect(res.text).not.toContain(p);
      }
    }
    const detail = await get(`/en/backoffice/supervisors/${sup.id}`, admin);
    expect(detail.text).toContain("+962790000102");
    expect(detail.text).toContain('name="areaId"');
    expect((await get("/en/backoffice/supervisors/999999", admin)).status).toBe(404);
  });

  it("creates a supervisor through the page; the one-time password forces a change before anything else", async () => {
    const admin = await login("admin@aqar.test");
    const created = await post("/en/backoffice/supervisors/new", admin, { name: "Page Supervisor", email: "page.sup@aqar.test", workPhone: "0790000155", phoneCountry: "JO" });
    expect(created.status).toBe(200);
    expect(created.headers["cache-control"]).toBe("private, no-store");
    const otp = /([A-Za-z2-9]{5}(?:-[A-Za-z2-9]{5}){3})/.exec(created.text)?.[1];
    expect(otp).toBeDefined();
    expect(created.text).toContain("shown only once");

    const cookie = await login("page.sup@aqar.test", otp!);
    for (const path of ["/en/jo/map", "/en/backoffice", "/ar/backoffice"]) {
      const res = await get(path, cookie);
      expect(res.status, path).toBe(302);
      expect(res.headers.location).toMatch(/^\/(ar|en)\/account\/password$/);
    }
    expect((await post("/en/listings/new", cookie, { propertyType: "apartment", listingType: "sale" })).status).toBe(403);
    const page = await get("/en/account/password", cookie);
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("private, no-store");
    expect(page.text).toContain("one-time password");

    const wrong = await post("/en/account/password", cookie, { currentPassword: "nope", newPassword: "page-sup-password", confirmPassword: "page-sup-password" });
    expect(wrong.status).toBe(401);
    const done = await post("/en/account/password", cookie, { currentPassword: otp!, newPassword: "page-sup-password", confirmPassword: "page-sup-password" });
    expect(done.status).toBe(302);
    expect(done.headers.location).toBe("/en/backoffice");
    expect((await get("/en/backoffice", cookie)).status).toBe(200);
  });

  it("page actions: deactivation needs a reason; password reset shows a new one-time password once", async () => {
    const admin = await login("admin@aqar.test");
    const sup = await db("users").where({ email: "sup.regions@aqar.test" }).first("id");
    const path = `/en/backoffice/supervisors/${sup.id}`;
    const noReason = await post(path, admin, { intent: "status", active: "false", reason: "" });
    expect(noReason.status).toBe(400);
    expect(noReason.text).toContain("Enter a reason");
    expect((await db("supervisor_profiles").where({ user_id: sup.id }).first("is_active")).is_active).toBe(true);

    const reset = await post(path, admin, { intent: "password" });
    expect(reset.status).toBe(200);
    expect(reset.text).toContain("New one-time password issued");
    const otp = /([A-Za-z2-9]{5}(?:-[A-Za-z2-9]{5}){3})/.exec(reset.text)?.[1];
    expect(otp).toBeDefined();
    await expect(login("sup.regions@aqar.test")).rejects.toThrow();
    // Shown once: the page itself does not carry it afterwards.
    expect((await get(path, admin)).text).not.toContain(otp!);
  });
});

/** Every input/select/textarea has an id or a name, and ids are unique on the page (browser form audit). */
function expectNamedControls(html: string, label: string) {
  const controls = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/g)].map((m) => m[0]);
  for (const c of controls) {
    if (/type="hidden"/.test(c)) continue;
    expect(/\s(id|name)="[^"]+"/.test(c), `${label}: ${c}`).toBe(true);
  }
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  expect(new Set(ids).size, `${label}: duplicate ids`).toBe(ids.length);
}

describe("moderation pages (milestone 7b)", () => {
  it("queues: supervisors see their own, the super_admin also the unassigned queue; private and noindex", async () => {
    const sup = await login("sup.amman@aqar.test");
    const page = await get("/ar/backoffice/listings", sup);
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("private, no-store");
    expect(page.headers["x-robots-tag"]).toBe("noindex");
    expect(page.text).toContain("مراجعة الإعلانات");
    const mine = await listingsTable(db).where({ status: "pending", assigned_supervisor_id: (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id }).pluck("id");
    for (const id of mine) expect(page.text).toContain(`href="/ar/backoffice/listings/${id}"`);
    expect((await get("/en/backoffice/listings?queue=unassigned", sup)).status).toBe(403);
    expectNamedControls(page.text, "queue ar");

    const admin = await login("admin@aqar.test");
    const all = await get("/en/backoffice/listings?queue=all", admin);
    expect(all.status).toBe(200);
    expect(all.text).toContain("All pending");
    expectNamedControls(all.text, "queue en");
    expect((await get("/en/backoffice/listings?queue=unassigned", admin)).status).toBe(200);

    // The overview's figures link to their lists.
    const home = await get("/en/backoffice", admin);
    for (const href of ["listings?queue=all", "listings?queue=unassigned", "supervisors", "agents?queue=all", "agents?queue=unassigned"]) {
      expect(home.text, href).toContain(`href="/en/backoffice/${href}"`);
    }
  });

  it("my open listings: status badges, no bulk approve or waiting time; only with queue=mine", async () => {
    const sup = await login("sup.amman@aqar.test");
    const supId = (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id;
    const open = await listingsTable(db).where({ assigned_supervisor_id: supId }).whereIn("status", ["pending", "returned", "published", "reserved"]).orderBy("updated_at", "desc").orderBy("id", "desc").select("id", "status");
    for (const lang of ["en", "ar"] as const) {
      const page = await get(`/${lang}/backoffice/listings?queue=mine&status=open`, sup);
      expect(page.status).toBe(200);
      expect(page.headers["cache-control"]).toBe("private, no-store");
      expect(page.text).toContain(lang === "en" ? "My open listings" : "إعلاناتي المفتوحة");
      for (const { id } of open.slice(0, 20)) expect(page.text).toContain(`href="/${lang}/backoffice/listings/${id}"`);
      expect(page.text).not.toContain('name="ids"');
      expectNamedControls(page.text, `open ${lang}`);
    }
    const en = await get("/en/backoffice/listings?queue=mine&status=open", sup);
    if (open.some((l: { status: string }) => l.status === "published")) expect(en.text).toContain(">Published<");
    expect(en.text).not.toMatch(/waiting \d/);
    expect((await get("/en/backoffice/listings?queue=all&status=open", sup)).status).toBe(400);
    expect((await get("/en/backoffice/listings?status=open", sup)).status).toBe(400);
  });

  it("review page: the true pin and highlighted contact details for staff in scope; 404 outside the scope", async () => {
    const sup = await login("sup.amman@aqar.test");
    const flagged = await listingsTable(db)
      .where({ status: "pending" })
      .where("description_ar", "like", "%0790009998%")
      .first("id", db.raw("ST_Y(point::geometry) AS lat"));
    const page = await get(`/ar/backoffice/listings/${flagged.id}`, sup);
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("private, no-store");
    expect(page.text).toContain(Number(flagged.lat).toFixed(6));
    expect(page.text).toMatch(/<mark[^>]*>[^<]*0790009998/);
    expectNamedControls(page.text, "review ar");
    const en = await get(`/en/backoffice/listings/${flagged.id}`, sup);
    expect(en.text).toContain("Approve and publish");
    expect(en.text).toContain("Contact details");
    expectNamedControls(en.text, "review en");
    // The pending listing pinned across the border has no area: only the super_admin sees it.
    const noArea = await listingsTable(db).where({ status: "pending" }).whereNull("admin_area_id").first("id");
    expect((await get(`/ar/backoffice/listings/${noArea.id}`, sup)).status).toBe(404);
    expect((await get(`/ar/backoffice/listings/${noArea.id}`, await login("admin@aqar.test"))).status).toBe(200);
  });

  it("returning through the page notifies the lister, who sees the bell, the notification and the wizard banner", async () => {
    const sup = await login("sup.amman@aqar.test");
    const supId = (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id;
    const owner1 = (await db("users").where({ email: "owner1@aqar.test" }).first("id")).id;
    const listing = await listingsTable(db).where({ status: "pending", assigned_supervisor_id: supId, owner_id: owner1 }).first("id");
    const noReason = await post(`/ar/backoffice/listings/${listing.id}`, sup, { intent: "return", reason: "", fields: "photos" });
    expect(noReason.status).toBe(400);
    const done = await post(`/ar/backoffice/listings/${listing.id}`, sup, { intent: "return", reason: "أضف صورة للمطبخ", fields: "photos" });
    expect(done.status).toBe(200);
    expect(done.text).toContain("أُعيد الإعلان للتعديل");
    expect((await listingsTable(db).where({ id: listing.id }).first("status")).status).toBe("returned");

    const owner = await login("owner1@aqar.test");
    const map = await get("/ar/jo/map", owner);
    expect(map.text).toMatch(/aria-label="الإشعارات \(/);
    const notes = await get("/ar/account/notifications", owner);
    expect(notes.status).toBe(200);
    expect(notes.headers["cache-control"]).toBe("private, no-store");
    expect(notes.text).toContain("أضف صورة للمطبخ");
    expect(notes.text).toContain(`href="/ar/listings/${listing.id}/edit?step=review"`);
    // The lister is never sent to a staff-only page: follow the link the page actually renders.
    expect(notes.text).not.toMatch(/href="\/ar\/backoffice\//);
    const editHref = notes.text.match(/href="([^"]*)"[^>]*>التعديل وإعادة الإرسال</)?.[1]?.replaceAll("&amp;", "&");
    expect(editHref).toBe(`/ar/listings/${listing.id}/edit?step=review`);
    const wizard = await get(editHref!, owner);
    expect(wizard.status).toBe(200);
    // The commission sentence names only this listing's own type (sale: the sale price; rent: the annual rent).
    const { listing_type } = await listingsTable(db).where({ id: listing.id }).first("listing_type");
    expect(["sale", "rent"]).toContain(listing_type);
    if (listing_type === "sale") {
      expect(wizard.text).toContain("العمولة عند بيع العقار عبر");
      expect(wizard.text).not.toContain("الإيجار السنوي");
    } else if (listing_type === "rent") {
      expect(wizard.text).toContain("العمولة عند تأجير العقار عبر");
      expect(wizard.text).not.toContain("السعر النهائي للبيع");
    }
    expect(wizard.text).toContain("طلب المراجع بعض التعديلات");
    expect(wizard.text).toContain("أضف صورة للمطبخ");
    expectNamedControls(wizard.text, "wizard returned");
    // Another user's notifications page never shows it.
    expect((await get("/ar/account/notifications", await login("owner2@aqar.test"))).text).not.toContain("أضف صورة للمطبخ");
  });
});

describe("availability pages (milestone 7b-2)", () => {
  it("the supervisors list and page show availability; the super_admin sets the cap through the page", async () => {
    const admin = await login("admin@aqar.test");
    const list = await get("/en/backoffice/supervisors", admin);
    expect(list.status).toBe(200);
    expect(list.text).toContain("Availability");
    expect(list.text).toMatch(/Available|At capacity|On leave/);
    const sup = await db("users").where({ email: "sup.amman@aqar.test" }).first("id");
    const page = await get(`/ar/backoffice/supervisors/${sup.id}`, admin);
    expect(page.status).toBe(200);
    expect(page.text).toContain("الحد الأقصى لعبء العمل");
    expectNamedControls(page.text, "supervisor page");
    const bad = await post(`/ar/backoffice/supervisors/${sup.id}`, admin, { intent: "capacity", maxOpenListings: "0" });
    expect(bad.status).toBe(400);
    const ok = await post(`/ar/backoffice/supervisors/${sup.id}`, admin, { intent: "capacity", maxOpenListings: "250" });
    expect(ok.status).toBe(200);
    expect((await db("supervisor_profiles").where({ user_id: sup.id }).first("max_open_listings")).max_open_listings).toBe(250);
  });

  it("a supervisor sees their own availability; nobody else reaches the page", async () => {
    const sup = await login("sup.amman@aqar.test");
    const page = await get("/ar/backoffice/availability", sup);
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("private, no-store");
    expect(page.text).toContain("توفّري");
    expectNamedControls(page.text, "my availability");
    expect((await get("/en/backoffice/availability", sup)).text).toContain("My availability");
    expect((await get("/ar/backoffice/availability", await login("admin@aqar.test"))).status).toBe(403);
    expect((await get("/ar/backoffice/availability", await login("owner1@aqar.test"))).status).toBe(403);
    // No other supervisor covers Amman city in the seed: no backup, so no leave form.
    expect(page.text).toContain("لا يوجد مشرف نشط يغطي كل هذه المناطق");
  });
});

describe("review tools pages (milestone 7d)", () => {
  it("settings: the super_admin in both languages, saved through the page; supervisors get 403", async () => {
    const admin = await login("admin@aqar.test");
    const ar = await get("/ar/backoffice/settings", admin);
    expect(ar.status).toBe(200);
    expect(ar.headers["cache-control"]).toBe("private, no-store");
    expect(ar.text).toContain("مهلة المراجعة");
    expectNamedControls(ar.text, "settings");
    expect((await get("/en/backoffice/settings", admin)).text).toContain("Review deadline (hours)");
    expect((await get("/ar/backoffice/settings", await login("sup.amman@aqar.test"))).status).toBe(403);
    const form = { code: "JO", reviewDeadlineHours: "48", licenseGraceDays: "15", defaultMaxOpenListings: "30", dlsAreaTolerancePct: "5", dlsPinDistanceM: "150", matchSizeTolerancePct: "5", matchDistanceM: "30" };
    expect((await post("/en/backoffice/settings", admin, { ...form, dlsPinDistanceM: "1" })).status).toBe(400);
    expect((await post("/en/backoffice/settings", admin, { ...form, dlsPinDistanceM: "175" })).status).toBe(200);
    expect((await db("countries").where({ code: "JO" }).first("dls_pin_distance_m")).dls_pin_distance_m).toBe(175);
    await db("countries").where({ code: "JO" }).update({ dls_pin_distance_m: 150 });
  });

  it("the review page shows the identifier panel and edit link; the edit page reuses the wizard's steps; parcel data stays in the back office", async () => {
    const admin = await login("admin@aqar.test");
    const land = await db("property_identifiers as i").join("listings as l", "l.property_id", "i.property_id").where({ "i.value_normalized": "017900900000088" }).first("l.id as listing_id");
    const review = await get(`/en/backoffice/listings/${land.listing_id}`, admin);
    expect(review.status).toBe(200);
    expect(review.text).toContain("017900900000088");
    expect(review.text).toContain("New check");
    expect(review.text).toContain(`/en/backoffice/listings/${land.listing_id}/edit`);
    const edit = await get(`/ar/backoffice/listings/${land.listing_id}/edit`, admin);
    expect(edit.status).toBe(200);
    expect(edit.text).toContain("حفظ التعديلات");
    expectNamedControls(edit.text, "staff edit");
    expect((await get(`/ar/backoffice/listings/${land.listing_id}/edit`, await login("owner1@aqar.test"))).status).toBe(403);
    // The public page of a published listing never carries the parcel key.
    const pub = await listingsTable(db).where({ id: land.listing_id }).first("status", "slug");
    if (pub.status === "published") expect((await get(`/en/property/${land.listing_id}-${pub.slug}`)).text).not.toContain("017900900000088");
  });

  it("the lister's price-proposal page: only the owner, accept through the page", async () => {
    const listing = await listingsTable(db, "p").join("users as u", "u.id", "p.owner_id").where({ "p.status": "published", "u.email": "owner1@aqar.test" }).whereNotNull("p.price").first("p.id", "p.price");
    const admin = await db("users").where({ email: "admin@aqar.test" }).first("id");
    const [proposal] = await db("listing_price_proposals")
      .insert({ listing_id: listing.id, property_id: await propertyOfListing(db, listing.id), proposed_by: admin.id, old_price: listing.price, proposed_price: 77000, currency: "JOD", reason: "سعر السوق" })
      .returning("id");
    const owner = await login("owner1@aqar.test");
    const page = await get(`/ar/account/price-proposals/${proposal.id}`, owner);
    expect(page.status).toBe(200);
    expect(page.text).toContain("سعر السوق");
    expect((await get(`/en/account/price-proposals/${proposal.id}`, owner)).text).toContain("Accept the price");
    expect((await get(`/ar/account/price-proposals/${proposal.id}`, await login("owner2@aqar.test"))).status).toBe(404);
    expect((await post(`/ar/account/price-proposals/${proposal.id}`, owner, { decision: "accept" })).status).toBe(200);
    expect(Number((await listingsTable(db).where({ id: listing.id }).first("price")).price)).toBe(77000);
  });
});
