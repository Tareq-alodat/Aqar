import { expect, test } from "@playwright/test";
import { expectPinsMatchList, waitForMap } from "./helpers";

/**
 * Journey 1 — map search (SPEC §5): the map loads in both languages; pins drawn = list total on load, after a
 * filter, after a pan and a zoom-out with search-as-I-move off (the stale prompt shows), and after "Search this
 * area"; the breadcrumb names the area at the map centre.
 */

test("map search: pins and list agree; breadcrumb follows the centre", async ({ page, request }) => {
  await page.goto("/ar/jo/map");
  await waitForMap(page);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectPinsMatchList(page, "on load (ar)");

  await page.goto("/en/jo/map");
  await waitForMap(page);
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  const all = await expectPinsMatchList(page, "on load (en)");
  expect(all).toBeGreaterThan(0);

  // The breadcrumb is the server's path at the map centre (the URL holds the view).
  await page.waitForURL(/lat=/);
  const u = new URL(page.url());
  const at = await request.get(`/api/v1/areas/at?country=JO&lng=${u.searchParams.get("lng")}&lat=${u.searchParams.get("lat")}&z=${u.searchParams.get("z")}`);
  const names = ((await at.json()) as { path: Array<{ nameEn: string }> }).path.map((a) => a.nameEn);
  const crumb = page.getByRole("navigation", { name: "Location in view" });
  await expect(crumb).toContainText("Jordan");
  for (const n of names) await expect(crumb).toContainText(n);

  // A filter: listing type "For sale".
  await page.locator("button:visible", { hasText: /^For sale$/ }).first().click();
  await page.waitForURL(/type=sale/);
  const sale = await expectPinsMatchList(page, "after the sale filter");
  expect(sale).toBeLessThanOrEqual(all);

  // Search as I move off: pan, then zoom out — the previous results stay, with the prompt.
  await page.locator('input[name="searchAsMove"]:visible').first().uncheck();
  const box = (await page.locator("canvas.maplibregl-canvas").boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + box.width / 4, cy + box.height / 5, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator("[data-stale-results]:visible")).toHaveCount(1);
  await expectPinsMatchList(page, "after a pan (search-as-I-move off)");
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(1_000);
  await expectPinsMatchList(page, "after a zoom-out (search-as-I-move off)");

  await page.locator("[data-stale-results]:visible").first().click();
  await expect(page.locator("[data-stale-results]:visible")).toHaveCount(0);
  await expectPinsMatchList(page, "after Search this area");
});
