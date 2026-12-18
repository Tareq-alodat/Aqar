import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { e2eDb, quickLogin, waitForMap } from "./helpers";

/**
 * Journey 16 — a new listing's country (SPEC §7, owner decisions 2026-12-18).
 * - An individual: the country is the first, required field of the location step (pre-filled from the header's
 *   country); they pick Kuwait, place the pin in Kuwait, submit; once approved the listing's breadcrumb starts at
 *   "الكويت" and it is on Kuwait's map.
 * - An office member: no country question; the listing takes the office's country (here an office in Kuwait).
 */

const TITLE = `E2E Kuwait flat ${Date.now().toString(36)}`;
let listingId = 0;

async function next(page: Page) {
  await page.getByRole("button", { name: /^(Next|Continue)$/ }).click();
}

/** A Kuwait area under a governorate, by English names. */
async function kuwaitArea(): Promise<{ id: number; gov: string; area: string }> {
  const db = e2eDb();
  const row = await db("admin_areas as a")
    .join("admin_areas as g", "g.id", "a.parent_id")
    .where({ "a.country_code": "KW", "a.is_active": true, "g.level": "governorate" })
    .orderBy("a.id")
    .first("a.id", "g.name_en as gov", "a.name_en as area");
  return row as { id: number; gov: string; area: string };
}

async function startApartment(page: Page) {
  await page.goto("/en/listings/new");
  await page.locator("label", { hasText: /^Residential$/ }).click();
  await page.locator("label", { hasText: /^Apartment$/ }).click();
  await page.locator("label", { hasText: /^For sale$/ }).click();
  await next(page);
  await page.waitForURL(/step=location/);
}

async function pinAt(page: Page, gov: string, area: string) {
  await page.locator("#location-governorate").selectOption({ label: gov });
  await page.locator("#location-city").selectOption({ label: area });
  const map = page.locator("canvas.maplibregl-canvas").first();
  await expect(map).toBeVisible();
  await page.waitForTimeout(2_500); // the fly-to animation
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByText("Your exact pin")).toBeVisible();
}

test.describe.serial("a new listing's country", () => {
  test("an individual picks Kuwait as the first, required field; the listing is in Kuwait", async ({ page }) => {
    test.setTimeout(180_000);
    const kw = await kuwaitArea();
    await quickLogin(page, "owner3@aqar.test");
    await startApartment(page);

    // The country comes first, is required, and is pre-filled with the header's country (Jordan here).
    const country = page.locator("#location-country");
    await expect(country).toHaveAttribute("required", "");
    await expect(country).toHaveValue("jo");
    await country.selectOption("kw");
    // The page reloads for Kuwait: its governorates in the jump list.
    await expect(page.locator("#location-governorate option", { hasText: kw.gov })).toHaveCount(1);
    await expect(country).toHaveValue("kw");
    await pinAt(page, kw.gov, kw.area);
    await next(page);

    await page.locator("#details-areaSqm").fill("120");
    await page.locator("input[id^='details-title']:visible").fill(TITLE);
    await page.locator("textarea[id^='details-description']:visible").fill("End-to-end Kuwait listing.");
    await next(page);
    await page.waitForURL(/step=ownership/);
    await page.getByRole("textbox", { name: "Price", exact: true }).fill("85000");
    await next(page);
    await page.waitForURL(/step=payment/);
    await next(page);
    await page.waitForURL(/step=finishes/);
    await next(page);
    const jpeg = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 150, g: 120, b: 90 } } }).jpeg().toBuffer();
    await page.locator("#photos-file").setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: jpeg });
    await expect(page.locator("img[src*='/uploads/']").first()).toBeVisible();
    await next(page);
    await page.locator("#review-accept-terms").check();
    await page.getByRole("button", { name: "Submit for review" }).click();
    await expect(page.getByRole("heading", { name: "Submitted for review" })).toBeVisible();

    const row = await e2eDb()("listings as l")
      .join("properties as p", "p.id", "l.property_id")
      .where((q) => q.where("l.title_ar", TITLE).orWhere("l.title_en", TITLE))
      .first("l.id", "l.status", "l.currency", "p.country_code");
    expect(row).toMatchObject({ status: "pending", currency: "KWD", country_code: "KW" });
    listingId = row.id;
  });

  test("once approved, its breadcrumb starts at الكويت and it is on Kuwait's map", async ({ page }) => {
    expect(listingId).toBeGreaterThan(0);
    await quickLogin(page, "admin@aqar.test");
    await page.goto(`/en/backoffice/listings/${listingId}`);
    await page.getByRole("button", { name: "Approve and publish" }).click();
    await expect(page.getByText(/Approved: the listing is published/)).toBeVisible();

    await page.goto(`/ar/property/${listingId}`);
    await expect(page.getByRole("navigation", { name: "الموقع" }).locator("[data-breadcrumb-country]")).toHaveText("الكويت");
    await page.goto(`/en/kw/map?q=${encodeURIComponent(TITLE)}`);
    await waitForMap(page);
    await expect(page.locator("aside")).toContainText(TITLE);
  });

  test("an office member is not asked: the listing takes the office's country", async ({ page }) => {
    const db = e2eDb();
    const kw = await kuwaitArea();
    const agent = await db("users").where({ email: "agent1@aqar.test" }).first("id");
    const { organization_id: org } = await db("organization_members").where({ user_id: agent.id }).whereNull("removed_at").first("organization_id");
    const { office_admin_area_id: before } = await db("organizations").where({ id: org }).first("office_admin_area_id");
    await db("organizations").where({ id: org }).update({ office_admin_area_id: kw.id });
    try {
      await quickLogin(page, "agent1@aqar.test");
      await startApartment(page);
      await expect(page.locator("#location-country")).toHaveCount(0);
      const id = Number(/listings\/(\d+)\/edit/.exec(page.url())![1]);
      expect((await db("listings as l").join("properties as p", "p.id", "l.property_id").where("l.id", id).first("p.country_code")).country_code).toBe("KW");
      // Its governorates are Kuwait's.
      await expect(page.locator("#location-governorate option", { hasText: kw.gov })).toHaveCount(1);
    } finally {
      await db("organizations").where({ id: org }).update({ office_admin_area_id: before });
    }
  });
});
