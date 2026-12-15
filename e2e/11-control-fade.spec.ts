import { expect, test, type Page } from "@playwright/test";
import { waitForMap, waitForPins, waitHydrated } from "./helpers";

/**
 * Journey 11 — a fixed control fades over a pin (SPEC §5.1): after a pan leaves a pin under the legend, the legend
 * button is marked `data-map-fade` and drawn at partial opacity so the pin shows through; it is back at full
 * opacity while the pointer is on it, and the mark goes once no pin is under it. The draw / "search as I move" pill
 * never fades (its switch shows a state) and sits directly below the area dropdowns. On desktop the map takes about
 * two thirds of the width, on the left, in both languages.
 */

type MapHandle = {
  getContainer(): HTMLElement;
  project(c: [number, number]): { x: number; y: number };
  panBy(o: [number, number], opts: { duration: number }): void;
  jumpTo(o: { center: [number, number]; zoom: number }): void;
};
type Win = Window & { __aqarMap?: MapHandle };

const legend = (page: Page) => page.locator("button[aria-controls]:visible", { hasText: /^Legend$/ });

test.use({ viewport: { width: 1366, height: 800 } });

test("the legend fades while a pin is under it, and comes back on hover or once the pin is gone", async ({ page }) => {
  await page.goto("/en/jo/map?lat=31.9555&lng=35.9008&z=16");
  await waitForMap(page);
  await waitHydrated(page);
  // A pin's position, once the first search has drawn some.
  const at = (await waitForPins(page))[0]!.at;
  await expect(legend(page)).toHaveCount(1);
  await expect(legend(page)).not.toHaveAttribute("data-map-fade");

  // Pan so a pin's tip sits just below the legend's bottom edge: its body is behind the button.
  await page.evaluate((at) => {
    const map = (window as Win).__aqarMap!;
    const c = map.getContainer().getBoundingClientRect();
    const b = [...document.querySelectorAll("button[aria-controls]")].find((x) => x.textContent?.trim() === "Legend")!.getBoundingClientRect();
    const p = map.project(at);
    map.panBy([p.x - (b.left - c.left + b.width / 2), p.y - (b.bottom - c.top + 6)], { duration: 0 });
  }, at);
  await expect(legend(page)).toHaveAttribute("data-map-fade", "");
  await expect.poll(() => legend(page).evaluate((e) => getComputedStyle(e).opacity)).toBe("0.4");

  // Full opacity while the pointer is on it, so it never fades away mid-use.
  await legend(page).hover();
  await expect.poll(() => legend(page).evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
  await page.mouse.move(5, 5);

  // No pin under it (the desert east of Amman has no listings): the mark goes.
  await page.evaluate(() => (window as Win).__aqarMap!.jumpTo({ center: [37.6, 30.4], zoom: 16 }));
  await expect(legend(page)).not.toHaveAttribute("data-map-fade");
});

const pill = (page: Page) => page.locator("[data-map-no-fade]:visible", { hasText: "Search as I move" });

test("the draw / search-as-I-move pill sits below the area dropdowns and stays fully visible with a pin under it", async ({ page }) => {
  await page.goto("/en/jo/map?lat=31.9555&lng=35.9008&z=16");
  await waitForMap(page);
  await waitHydrated(page);
  const at = (await waitForPins(page))[0]!.at;
  await expect(pill(page)).toHaveCount(1);
  await expect(pill(page)).toContainText("Search as I move");

  // Directly below the jump-to dropdowns, not over them.
  const jump = page.locator("select[name=jumpGovernorate]:visible");
  const [j, p] = [await jump.boundingBox(), await pill(page).boundingBox()];
  expect(p!.y).toBeGreaterThanOrEqual(j!.y + j!.height);

  // Pan so a pin sits under the pill: unlike the legend, it is never marked and keeps full opacity.
  await page.evaluate((at) => {
    const map = (window as Win).__aqarMap!;
    const c = map.getContainer().getBoundingClientRect();
    const b = [...document.querySelectorAll("[data-map-no-fade]")].find((x) => x.textContent?.includes("Search as I move"))!.getBoundingClientRect();
    const p = map.project(at);
    map.panBy([p.x - (b.left - c.left + b.width / 2), p.y - (b.bottom - c.top + 6)], { duration: 0 });
  }, at);
  // The legend check above proves the fade runs after a pan; give it the same chance here.
  await page.waitForTimeout(500);
  await expect(pill(page)).not.toHaveAttribute("data-map-fade");
  expect(await pill(page).evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
});

for (const lang of ["en", "ar"]) {
  test(`desktop (${lang}): the map takes about two thirds of the width, on the left, and the list the rest`, async ({ page }) => {
    await page.goto(`/${lang}/jo/map`);
    await waitForMap(page);
    const map = (await page.locator("[data-map-pins]").boundingBox())!;
    const list = (await page.locator("aside").first().boundingBox())!;
    expect(map.x).toBeLessThan(list.x);
    expect(map.width / (map.width + list.width)).toBeGreaterThan(0.62);
    expect(map.width / (map.width + list.width)).toBeLessThan(0.7);
  });
}
