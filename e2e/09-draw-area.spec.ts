import { expect, test, type Page } from "@playwright/test";
import { encodePolygon } from "../app/modules/search/schemas/mapSearch";
import { expectPinsMatchList, waitForMap, waitHydrated, centreMap, waitForPins } from "./helpers";

/**
 * Journey 9 — draw to search (SPEC §5.2): drawing a polygon puts it in the URL and the results follow it; "Clear
 * area" and "Re-center" show only while it is active. After zooming and panning away, "Re-center" fits the map back
 * to the polygon without changing the search; "Clear area" removes it and both buttons go.
 */

const params = (page: Page) => new URL(page.url()).searchParams;
const recenter = (page: Page) => page.locator("[data-recenter-area]:visible");
const clear = (page: Page) => page.locator("button:visible", { hasText: /^Clear area$/ });

async function canvasBox(page: Page) {
  await centreMap(page);
  return (await page.locator("canvas.maplibregl-canvas").first().boundingBox())!;
}

test("draw to search: re-center fits the map back to the drawn area; clear removes it", async ({ page }) => {
  await page.goto("/en/jo/map?lat=31.95&lng=35.91&z=12");
  await waitForMap(page);
  await waitHydrated(page);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await waitForPins(page);
  await expect(recenter(page)).toHaveCount(0);

  // Draw a quadrilateral around the centre (terra-draw closes the ring on a click on its first corner).
  await page.locator("button:visible", { hasText: /^Draw an area$/ }).first().click();
  const c = await canvasBox(page);
  const cx = c.x + c.width / 2;
  const cy = c.y + c.height / 2;
  // Clear of the overlays at the map's top (the area dropdowns and the draw pill), whatever the map's height (it is
  // shorter on short screens).
  const dy = Math.min(110, Math.round(c.height * 0.18));
  const corners: Array<[number, number]> = [
    [cx - 150, cy - dy],
    [cx + 150, cy - dy],
    [cx + 150, cy + dy],
    [cx - 150, cy + dy],
    [cx - 150, cy - dy],
  ];
  for (const [x, y] of corners) {
    await page.mouse.click(x, y);
    await page.waitForTimeout(150);
  }
  await page.waitForURL(/poly=/);
  const poly = params(page).get("poly");
  await expect(clear(page)).toHaveCount(1);
  await expect(recenter(page)).toHaveCount(1);
  await expectPinsMatchList(page, "after drawing");

  // Where "Re-center" puts the map: read it once, then move away and come back.
  await recenter(page).click();
  await page.waitForTimeout(1_500);
  const fitted = { lat: Number(params(page).get("lat")), lng: Number(params(page).get("lng")), z: Number(params(page).get("z")) };

  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, 1_200);
  await page.waitForTimeout(800);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + c.width / 3, cy + c.height / 4, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(1_000);
  const away = Number(params(page).get("z"));
  expect(Math.abs(away - fitted.z)).toBeGreaterThan(0.5);
  // The polygon still decides the search while the camera is elsewhere.
  expect(params(page).get("poly")).toBe(poly);

  await recenter(page).click();
  await expect.poll(() => Math.abs(Number(params(page).get("z")) - fitted.z), { timeout: 10_000 }).toBeLessThan(0.05);
  expect(Math.abs(Number(params(page).get("lat")) - fitted.lat)).toBeLessThan(0.001);
  expect(Math.abs(Number(params(page).get("lng")) - fitted.lng)).toBeLessThan(0.001);
  expect(params(page).get("poly")).toBe(poly);
  await expectPinsMatchList(page, "after re-center");

  await clear(page).first().click();
  await expect.poll(() => params(page).get("poly")).toBeNull();
  await expect(recenter(page)).toHaveCount(0);
  await expect(clear(page)).toHaveCount(0);
});

test("draw to search: a shared link with a drawn area shows both buttons in Arabic, and re-center fits to it", async ({ page }) => {
  const ring: Array<[number, number]> = [
    [35.85, 31.93],
    [35.93, 31.93],
    [35.93, 31.99],
    [35.85, 31.99],
  ];
  // Opened far from the area: the buttons show because the polygon is active, wherever the camera is.
  await page.goto(`/ar/jo/map?lat=32.5&lng=35.9&z=9&poly=${encodeURIComponent(encodePolygon(ring))}`);
  await waitForMap(page);
  await waitHydrated(page);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("button:visible", { hasText: /^مسح المنطقة$/ })).toHaveCount(1);
  await expect(recenter(page)).toHaveText("إعادة التوسيط");
  await recenter(page).click();
  // The map centre moves into the drawn area.
  await expect
    .poll(() => {
      const lat = Number(params(page).get("lat"));
      const lng = Number(params(page).get("lng"));
      return lat > 31.93 && lat < 31.99 && lng > 35.85 && lng < 35.93;
    })
    .toBe(true);
});
