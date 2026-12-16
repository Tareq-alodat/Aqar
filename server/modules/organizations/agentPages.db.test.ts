import { randomBytes } from "node:crypto";
import { syncListings } from "../../db/test/listingCopy";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, todayIn } from "../../../app/modules/organizations/license";
import { createServer, type AqarServer } from "../../app/createServer";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { refreshListingRisk } from "../listings/services/riskChecks";
import { env, requireSecrets } from "../../kernel/env";
import { createLimiters } from "../../kernel/services/rateLimitService";

/**
 * Milestone 7c pages, server-rendered through the real dev setup: the applicant's registration
 * page (multipart page action), the back-office queue and review screens (scope, private headers,
 * decisions), the licence banner on the listing review, the wizard notice, notifications, and
 * that licence and document data never reach public pages.
 */

const BASE = "http://localhost:3996";
let db: Knex;
let server: AqarServer;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  server = await createServer({
    isProduction: false,
    port: 3996,
    publicBaseUrl: BASE,
    uploadDir: "./uploads",
    privateUploadDir: env.PRIVATE_UPLOAD_DIR,
    db,
    authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    phoneSecrets: () => requireSecrets(),
    hmr: false,
    logRequests: false,
    limiters: {
      ...createLimiters(),
      authIp: new RateLimiterMemory({ keyPrefix: "auth_ip_agents", points: 1000, duration: 60 }),
      loginEmail: new RateLimiterMemory({ keyPrefix: "login_email_agents", points: 1000, duration: 60 }),
    },
  });
});

afterAll(async () => {
  await server?.close();
  await db?.destroy();
});

const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
async function login(email: string): Promise<string> {
  const res = await request(server.app).post("/api/v1/auth/login").set("Origin", BASE).send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return cookieOf(res);
}
const get = (path: string, cookie?: string) => (cookie ? request(server.app).get(path).set("Cookie", cookie) : request(server.app).get(path));
const page = (path: string, cookie: string) => request(server.app).post(path).set("Host", new URL(BASE).host).set("Origin", BASE).set("Cookie", cookie);
const pdf = Buffer.from(`%PDF-1.4\n1 0 obj << >> endobj\n% licence ${"-".repeat(64)}\ntrailer << >>\n%%EOF\n`);

describe("applicant pages", () => {
  it("visitors log in first; staff can't register; owners see the form in both languages, private and noindex", async () => {
    const anon = await get("/ar/account/agent-application");
    expect(anon.status).toBe(302);
    expect(anon.headers.location).toContain("/ar/login?next=");
    expect((await get("/ar/account/agent-application", await login("sup.amman@aqar.test"))).status).toBe(403);

    const owner = await login("owner1@aqar.test");
    for (const [lang, text] of [
      ["ar", "رقم رخصة المكتب العقاري"],
      ["en", "Real-estate office licence number"],
    ] as const) {
      const res = await get(`/${lang}/account/agent-application`, owner);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.headers["x-robots-tag"]).toBe("noindex");
      expect(res.text).toContain(text);
      expect(res.text).toMatch(/enctype="multipart\/form-data"/i);
      // owner1's earlier registration was rejected: the reason is shown, and they can apply again.
      expect(res.text).toContain(lang === "ar" ? "لم تتم الموافقة" : "Not approved");
    }
  });

  it("registers through the page (multipart), then shows the status; the supervisor sees it in the queue", async () => {
    const owner = await login("owner1@aqar.test");
    const abdoun = (await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first("id")).id;
    const res = await page("/en/account/agent-application", owner)
      .field("intent", "apply")
      .field("applicantType", "individual")
      .field("companyNameAr", "مكتب أحمد الجديد")
      .field("licenseNumber", "DLS-2026-7001")
      .field("licenseExpiresOn", addDays(todayIn(), 200))
      .field("contactPhone", "0795554433")
      .field("officeAreaId", String(abdoun))
      .attach("license", pdf, "licence.pdf");
    expect(res.status, res.text.slice(0, 300)).toBe(302);
    expect(res.headers.location).toBe("/en/account/agent-application?done=apply");
    const status = await get("/en/account/agent-application?done=apply", owner);
    expect(status.text).toContain("Your registration was sent");
    expect(status.text).toContain("DLS-2026-7001");
    expect(status.text).not.toContain("795554433");

    const sup = await login("sup.amman@aqar.test");
    const queue = await get("/en/backoffice/agents", sup);
    expect(queue.status).toBe(200);
    expect(queue.headers["cache-control"]).toBe("private, no-store");
    expect(queue.text).toContain("مكتب أحمد الجديد");
  });

  it("an 'I'm an agent' sign-up continues to the registration page, and the wizard says why listing waits", async () => {
    const res = await page("/ar/register", "")
      .type("form")
      .send({ name: "سامر الوسيط", email: "page.agent@aqar.test", password: "a-long-password-123", asAgent: "on" });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/ar/account/agent-application");
    const cookie = cookieOf(res);
    expect((await get("/ar/account/agent-application", cookie)).text).toContain("سجّلت كوسيط عقاري");
    const wizard = await get("/ar/listings/new", cookie);
    expect(wizard.text).toContain("يمكنك إرسال الإعلانات بعد الموافقة على تسجيلك");
  });
});

describe("back-office pages", () => {
  it("review: in scope only, documents linked through the audited API, approve through the page with the DLS check", async () => {
    const sup = await login("sup.amman@aqar.test");
    const id = (await db("agent_applications").where({ user_id: (await db("users").where({ email: "owner2@aqar.test" }).first("id")).id }).first("id")).id;
    const res = await get(`/ar/backoffice/agents/${id}`, sup);
    expect(res.status).toBe(200);
    expect(res.headers["x-robots-tag"]).toBe("noindex");
    expect(res.text).toContain(`/api/v1/backoffice/agent-applications/${id}/documents/`);
    expect(res.text).not.toMatch(/agent-docs\/|\+962790000301/);
    expect((await get(`/ar/backoffice/agents/${id}`, await login("sup.regions@aqar.test"))).status).toBe(404);

    const without = await page(`/ar/backoffice/agents/${id}`, sup).type("form").send({ intent: "approve", company: "new" });
    expect(without.status).toBe(409);
    expect(without.text).toContain("أكّد أنك تحققت من الرخصة");
    const ok = await page(`/ar/backoffice/agents/${id}`, sup).type("form").send({ intent: "approve", company: "new", confirmLicenseChecked: "on" });
    expect(ok.status).toBe(200);
    expect(await db("users").where({ email: "owner2@aqar.test" }).first("role")).toEqual({ role: "agent" });

    // The applicant's notification links to their registration page.
    const notes = await get("/en/account/notifications", await login("owner2@aqar.test"));
    expect(notes.text).toContain("is approved");
    expect(notes.text).toContain('href="/en/account/agent-application"');
  });

  it("the licence list and the listing review show the grace period; approving needs the renewal confirmation", async () => {
    const agent = await db("users as u").join("organization_members as m", "m.user_id", "u.id").whereNull("m.removed_at").where("u.email", "agent1@aqar.test").first("u.id", "m.organization_id");
    await db("organizations").where({ id: agent.organization_id }).update({ license_expires_on: addDays(todayIn(), -2) });
    const listing = await db("properties").where({ owner_id: agent.id, status: "published" }).orderBy("id").first("id");
    await db("properties").where({ id: listing.id }).update({ status: "pending", review_started_at: db.fn.now() });
    await syncListings(db); // OR-0b: the services read the listing
    await db.transaction((trx) => refreshListingRisk(trx, listing.id));
    const admin = await login("admin@aqar.test");

    const licenses = await get("/en/backoffice/agents?view=licenses", admin);
    expect(licenses.text).toContain("Expired – grace period");
    const queue = await get("/en/backoffice/listings?queue=all", admin);
    expect(queue.text).toContain("Warning: Office licence in grace");
    const review = await get(`/en/backoffice/listings/${listing.id}`, admin);
    expect(review.text).toContain("Office licence in grace");
    expect(review.text).toContain('name="confirmLicenseRenewal"');
    const refused = await page(`/en/backoffice/listings/${listing.id}`, admin).type("form").send({ intent: "approve", confirmLocation: "on", confirmContactDetails: "on" });
    expect(refused.text).toContain("confirm the renewal first");
    const ok = await page(`/en/backoffice/listings/${listing.id}`, admin)
      .type("form")
      .send({ intent: "approve", confirmLocation: "on", confirmContactDetails: "on", confirmLicenseRenewal: "on" });
    expect(ok.status).toBe(200);
    expect(await db("properties").where({ id: listing.id }).first("status")).toEqual({ status: "published" });

    // Public pages never carry licence or registration numbers.
    const pub = await get(`/en/property/${listing.id}`);
    expect([200, 301]).toContain(pub.status);
    const html = pub.status === 301 ? (await get(pub.headers.location as string)).text : pub.text;
    for (const secret of ["DEV-0001", "DEV-CR-0001", "agent-docs"]) expect(html).not.toContain(secret);
  });
});
