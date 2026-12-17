import { expect, test, type Page } from "@playwright/test";

/**
 * Map first load (SPEC §5.2): on a phone the pins and clusters arrive at the country's default view, and the loading
 * overlay covers the map the whole time until they are drawn, also while the basemap is still loading (it is slowed
 * here: every request to another host waits), then goes. From md the map is the viewport less the header and 32 px
 * (at least 640 px, SPEC §14.12), so scrolled to just under the sticky header it fits on one screen, also on staging,
 * where the demo strip sits above the header.
 */

const BASEMAP_DELAY_MS = 3_000;

/** Features of our pin, building, dot and cluster layers that the map has drawn (dev builds expose the map). */
async function drawnPins(page: Page): Promise<number> {
  return page.evaluate(() => {
    type Layer = { id: string };
    type M = { getStyle(): { layers: Layer[] }; isStyleLoaded(): boolean; queryRenderedFeatures(o: { layers: string[] }): unknown[] };
    const map = (window as unknown as { __aqarMap?: M }).__aqarMap;
    if (!map) return 0;
    try {
      const layers = map.getStyle().layers.map((l) => l.id).filter((id) => /^aqar-(pins|buildings|dots|clusters)$/.test(id));
      return layers.length ? map.queryRenderedFeatures({ layers }).length : 0;
    } catch {
      return 0; // the style is not loaded yet
    }
  });
}

test("phone: the first pins arrive at the default view and the overlay stays until they are drawn", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const base = new URL(test.info().project.use.baseURL!).origin;
  await page.route(
    (url) => url.origin !== base,
    async (route) => {
      await new Promise((r) => setTimeout(r, BASEMAP_DELAY_MS));
      await route.continue().catch(() => undefined);
    },
  );
  const t0 = Date.now();
  await page.goto("/ar/jo/map");
  await expect(page.locator("[data-map-loading]")).toBeVisible();

  // Sample until pins are drawn: the overlay never leaves before.
  let drawn = 0;
  while (Date.now() - t0 < 60_000) {
    drawn = await drawnPins(page);
    const overlay = await page.locator("[data-map-loading]").count();
    if (drawn > 0) break;
    expect(overlay, `overlay while nothing is drawn (${Date.now() - t0} ms)`).toBeGreaterThan(0);
    await page.waitForTimeout(100);
  }
  expect(drawn, "pins or clusters drawn at the default view").toBeGreaterThan(0);
  expect(new URL(page.url()).searchParams.get("z") ?? "8").toMatch(/^8(\.0+)?$/);
  test.info().annotations.push({ type: "first pins drawn", description: `${Date.now() - t0} ms (basemap slowed by ${BASEMAP_DELAY_MS} ms a request)` });
  await expect(page.locator("[data-map-loading]")).toHaveCount(0);
  await context.close();
});

for (const staging of [false, true]) {
  test(`1024×768: the map is the viewport less the header and 32 px${staging ? " and the staging strip" : ""}, at least 640 px`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await context.newPage();
    await page.goto("/ar/jo/map");
    await page.waitForSelector("canvas.maplibregl-canvas", { state: "attached", timeout: 60_000 });
    if (staging) {
      // What root.tsx and StagingBanner do on staging: the 1.5rem strip above the header and its height variable
      // (added after hydration, which would drop them again).
      await page.evaluate(() => {
        document.body.style.setProperty("--aqar-banner-h", "1.5rem");
        const strip = document.createElement("div");
        strip.style.height = "1.5rem";
        document.body.prepend(strip);
      });
    }
    const box = await page.locator("[data-map-pins]").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { height: Math.round(r.height), vh: innerHeight };
    });
    // Header 74 px, 32 px of room, the 24 px strip on staging.
    expect(box.height, `map height in a ${box.vh} px viewport`).toBe(Math.max(640, box.vh - 74 - 32 - (staging ? 24 : 0)));
    await context.close();
  });
}
