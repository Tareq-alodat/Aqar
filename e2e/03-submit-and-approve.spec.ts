import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { e2eDb, quickLogin, waitForMap } from "./helpers";

/**
 * Journeys 3 and 4 (one serial file: the approval needs the submitted listing).
 * 3 — submit wizard to pending (SPEC §7): type → pin (area detected) → details → photo → review with the terms
 *     checkbox → submit; the listing is `pending` and assigned to the area's supervisor.
 * 4 — supervisor approve (SPEC §4.2): the Amman supervisor approves it from the review page; it is published and
 *     found on the map.
 */

// No long digit runs: 9+ digits read as a phone number (contact-details detector, SPEC §8.1).
const TITLE = `E2E apartment ${Date.now().toString(36)}`;
let listingId = 0;

async function next(page: Page) {
  await page.getByRole("button", { name: /^(Next|Continue)$/ }).click();
}

test.describe.serial("submit and approve", () => {
  test("3: submit wizard to pending, assigned to the area's supervisor", async ({ page }) => {
    await quickLogin(page, "owner2@aqar.test");
    await page.goto("/en/listings/new");

    // Type: residential apartment for sale.
    await page.locator("label", { hasText: /^Residential$/ }).click();
    await page.locator("label", { hasText: /^Apartment$/ }).click();
    await page.locator("label", { hasText: /^For sale$/ }).click();
    await next(page);

    // Location: Amman, then a pin at the map centre; the area is detected by the server.
    await page.locator("#location-governorate").selectOption({ label: "Amman" });
    await page.locator("#location-city").selectOption({ label: "Amman" });
    const map = page.locator("canvas.maplibregl-canvas").first();
    await expect(map).toBeVisible();
    await page.waitForTimeout(2_500); // the fly-to animation
    const box = (await map.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByText("Your exact pin")).toBeVisible();
    await next(page);

    // Details: price, size, title.
    await page.locator("#details-price").fill("95000");
    await page.locator("#details-areaSqm").fill("140");
    await page.locator("input[id^='details-title']:visible").fill(TITLE);
    await page.locator("textarea[id^='details-description']:visible").fill("End-to-end test listing.");
    await next(page);

    // Photos: one generated JPEG through the normal upload pipeline.
    const jpeg = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 120, g: 140, b: 170 } } }).jpeg().toBuffer();
    await page.locator("#photos-file").setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: jpeg });
    await expect(page.locator("img[src*='/uploads/']").first()).toBeVisible();
    await next(page);

    // Review: the terms checkbox, then submit.
    await page.locator("#review-accept-terms").check();
    await page.getByRole("button", { name: "Submit for review" }).click();
    await expect(page.getByRole("heading", { name: "Submitted for review" })).toBeVisible();

    const row = await e2eDb()("properties as p")
      .join("users as u", "u.id", "p.owner_id")
      .leftJoin("users as s", "s.id", "p.assigned_supervisor_id")
      .where({ "u.email": "owner2@aqar.test" })
      // The title went into the wizard's first language tab (Arabic or English).
      .where((q) => q.where("p.title_ar", TITLE).orWhere("p.title_en", TITLE))
      .first("p.id", "p.status", "s.email as supervisor");
    expect(row).toMatchObject({ status: "pending", supervisor: "sup.amman@aqar.test" });
    listingId = row.id;
  });

  test("4: the Amman supervisor approves it; it is published and on the map", async ({ page }) => {
    expect(listingId).toBeGreaterThan(0);
    await quickLogin(page, "sup.amman@aqar.test");
    await page.goto("/en/backoffice/listings");
    await expect(page.getByText(TITLE)).toBeVisible();
    await page.goto(`/en/backoffice/listings/${listingId}`);
    await page.getByRole("button", { name: "Approve and publish" }).click();
    await expect(page.getByText(/Approved: the listing is published/)).toBeVisible();
    expect((await e2eDb()("properties").where({ id: listingId }).first("status")).status).toBe("published");

    await page.goto(`/en/jo/map?q=${encodeURIComponent(TITLE)}`);
    await waitForMap(page);
    await expect(page.locator("aside")).toContainText(TITLE);
  });
});
