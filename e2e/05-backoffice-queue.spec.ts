import { expect, test } from "@playwright/test";
import { e2eDb, quickLogin } from "./helpers";

/**
 * Journey 6 — back-office queue (SPEC §9, §4.2): the super_admin sees the seeded overdue and flagged listings;
 * bulk approve skips the flagged ones and says why; the regions supervisor doesn't see Amman's listings (scope).
 */

test("queue: overdue and flags, bulk approve skips flagged, scope isolation", async ({ page }) => {
  // The seed's pending listings (scenario listings 40–42): contact details, a duplicate parcel (a match), a pin outside every area.
  // A listing's offer is on listings, its location on its property (SPEC §40.1a, OR-0c PR 4).
  const pending = (await e2eDb()("listings as l")
    .join("properties as p", "p.id", "l.property_id")
    .leftJoin("admin_areas as a", "a.id", "p.admin_area_id")
    .where("l.status", "pending")
    // Not journey 3's listing (titles may be null in one language).
    .whereRaw("coalesce(l.title_ar, '') || coalesce(l.title_en, '') NOT LIKE ?", ["%E2E apartment%"])
    .orderBy("l.id")
    .select("l.id", "l.title_en", "l.title_ar", "a.name_en as area")) as Array<{ id: number; title_en: string | null; title_ar: string; area: string | null }>;
  expect(pending.length).toBe(3);

  await quickLogin(page, "admin@aqar.test");
  // The overview's figures link to their lists.
  await page.goto("/en/backoffice");
  await page.getByRole("link", { name: /All pending listings/ }).click();
  await expect(page).toHaveURL(/\/en\/backoffice\/listings\?queue=all$/);
  await expect(page.getByRole("navigation", { name: "Queues" }).getByRole("link", { name: /All pending/ })).toHaveAttribute("aria-current", "page");
  const queue = page.locator("main");
  await expect(queue).toContainText("Overdue");
  await expect(queue).toContainText("Contact details in text");
  await expect(queue).toContainText("Warning: Location to check");

  // Bulk approve everything: every seeded pending listing needs a confirmation or shows a warning.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const boxes = page.locator('input[type="checkbox"][name="ids"]');
  const n = await boxes.count();
  expect(n).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < n; i++) await boxes.nth(i).check();
  await page.getByRole("button", { name: "Approve selected" }).click();
  await expect(queue).toContainText(/0 approved, \d+ skipped/);
  await expect(queue).toContainText("has contact details");
  await expect(queue).toContainText("needs the location confirmed");
  // With the match check on (OR-0c PR 6a), the seeded duplicate parcel is set aside as a match with another lister's property.
  await expect(queue).toContainText("matches another lister's property");
  const still = await e2eDb()("listings").whereIn("id", pending.map((p) => p.id)).pluck("status");
  expect(still).toEqual(["pending", "pending", "pending"]);

  // Scope: the regions supervisor (every governorate but Amman) sees none of Amman's pending listings.
  const amman = pending.filter((p) => p.area !== null);
  expect(amman.length).toBeGreaterThan(0);
  await quickLogin(page, "sup.regions@aqar.test");
  await page.goto("/en/backoffice/listings");
  for (const p of amman) {
    await expect(page.locator("main")).not.toContainText(p.title_en ?? p.title_ar);
    const res = await page.goto(`/en/backoffice/listings/${p.id}`);
    expect(res?.status()).toBe(404);
  }
});
