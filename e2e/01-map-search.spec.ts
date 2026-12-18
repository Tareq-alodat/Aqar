import { expect, test } from "@playwright/test";
import { e2eDb, expectPinsMatchList, pinsAndTotal, waitForMap } from "./helpers";

/**
 * Journey 1 — map search (SPEC §5): the map loads in both languages; pins drawn = list total on load, after a
 * filter, after a pan and a zoom-out with search-as-I-move off (the stale prompt shows), and after "Search this
 * area"; the breadcrumb names the area at the map centre. "Near me" (SPEC §5.6): outside every active country it is
 * refused with the list of countries; near on → choose Irbid → Irbid's results (choosing an area turns near off,
 * and near clears the area); an old link with both keeps the area; an empty result names the narrowing filters. The
 * result count never changes after load for the same URL.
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

  // The breadcrumb is the server's path at the map centre (the URL holds the view), up to the deepest area the view
  // shows (SPEC §5.2): at the country view, the country only. The governorate dropdown shows the same place.
  await page.waitForURL(/lat=/);
  const u = new URL(page.url());
  const at = await request.get(`/api/v1/areas/at?country=JO&lng=${u.searchParams.get("lng")}&lat=${u.searchParams.get("lat")}&z=${u.searchParams.get("z")}`);
  const names = ((await at.json()) as { path: Array<{ nameEn: string }> }).path.map((a) => a.nameEn);
  const crumb = page.getByRole("navigation", { name: "Location in view" });
  await expect(crumb).toContainText("Jordan");
  const parts = (await crumb.locator("li").allTextContents()).map((p) => p.replace("›", "").trim()).slice(1);
  expect(names).toEqual(expect.arrayContaining(parts));
  const governorate = await page.locator('select[name="jumpGovernorate"]:visible').first().evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? "");
  expect(governorate).toBe(parts[0] ?? "All governorates");

  // A filter: the transaction "Buy" (listing type sale) in the discovery bar.
  await page.getByRole("group", { name: "Transaction" }).getByRole("button", { name: "Buy" }).click();
  await page.waitForURL(/type=sale/);
  const sale = await expectPinsMatchList(page, "after the sale filter");
  expect(sale).toBeLessThanOrEqual(all);

  // Search as I move off: pan, then zoom out — the previous results stay, with the prompt.
  await page.locator('input[name="searchAsMove"]:visible').first().uncheck();
  // The map sits below the hero: centre it in the viewport so the drag stays on it.
  await page.locator("[data-map-pins]").evaluate((el) => el.scrollIntoView({ block: "center" }));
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

test("near me: outside the active countries, and near and an area exclude each other", async ({ page, context }) => {
  const irbid = (await e2eDb()("admin_areas").where({ country_code: "JO", level: "governorate", name_en: "Irbid" }).first("id")) as { id: number };
  await context.grantPermissions(["geolocation"]);
  const nearMe = page.locator("button:visible", { hasText: /^Near me$/ }).first();

  // In Saudi Arabia (not active): no near, and a message naming where Aqarest is available (the e2e database has
  // Jordan and the test markets Kuwait, Egypt and Germany on).
  await context.setGeolocation({ longitude: 46.675, latitude: 24.714 });
  await page.goto("/en/jo/map");
  await waitForMap(page);
  await nearMe.click();
  const message = page.getByTestId("near-unavailable");
  await expect(message).toContainText("Aqarest isn't available where you are yet — currently in:");
  await expect(message).toContainText("Jordan");
  await expect(message.getByRole("link", { name: "Open the Jordan map" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("near")).toBeNull();

  // A shared link with that location: the same message, and the search runs without it (no refused request,
  // and the page hydrates without a mismatch).
  const errors: string[] = [];
  page.on("console", (m) => void (m.type() === "error" && errors.push(m.text())));
  await page.goto("/ar/jo/map?near=46.675,24.714");
  await expect(page.getByTestId("near-unavailable")).toContainText("\u2068Aqarest\u2069 غير متاح في موقعك بعد — المتاح حالياً:");
  await expect.poll(() => new URL(page.url()).searchParams.get("near")).toBeNull();
  await page.waitForLoadState("networkidle").catch(() => undefined);
  expect(errors).toEqual([]);

  // In Amman: near on, then choose Irbid → near is turned off (with a notice) and Irbid's results appear.
  await context.setGeolocation({ longitude: 35.91, latitude: 31.95 });
  await page.goto("/en/jo/map");
  await waitForMap(page);
  await nearMe.click();
  await page.waitForURL(/near=/);
  // The browser's URL changes just before the page commits the change: wait for the "near me" control.
  await expect(page.locator('select[name="radius"]:visible').first()).toBeVisible();
  await page.locator('select[name="jumpGovernorate"]:visible').first().selectOption(String(irbid.id));
  await page.waitForURL(new RegExp(`area=${irbid.id}`));
  expect(new URL(page.url()).searchParams.get("near")).toBeNull();
  await expect(page.getByRole("status").filter({ hasText: "Near me is off: you chose an area." })).toBeVisible();
  const inIrbid = await expectPinsMatchList(page, "Irbid after near me");
  expect(inIrbid).toBeGreaterThan(0);

  // Near on again: the area filter is removed, with a notice.
  await nearMe.click();
  await page.waitForURL(/near=/);
  await expect(page.locator('select[name="radius"]:visible').first()).toBeVisible();
  expect(new URL(page.url()).searchParams.get("area")).toBeNull();
  await expect(page.getByRole("status").filter({ hasText: "The area filter was removed: searching near you." })).toBeVisible();

  // An old link with both keeps the area and drops near.
  await page.goto(`/en/jo/map?area=${irbid.id}&near=35.91,31.95`);
  await waitForMap(page);
  await expect(page.getByRole("button", { name: "Remove the area filter: Irbid" }).first()).toBeVisible();
  await expect(nearMe).toBeVisible();
  expect(await expectPinsMatchList(page, "old link with area and near")).toBe(inIrbid);

  // No results while filters narrow them: they are listed, each removable, plus "clear all filters".
  await page.goto(`/en/jo/map?near=35.91,31.95&radius=1&minPrice=999999999`);
  await waitForMap(page);
  await expect.poll(async () => (await pinsAndTotal(page)).total).toBe(0);
  const empty = page.getByTestId("empty-filtered").first();
  await expect(empty).toContainText("These filters narrow the results");
  await expect(empty.locator("[data-filter]")).toHaveText(["Near me", "Price"]);
  await empty.getByRole("button", { name: "Remove: Price" }).click();
  await page.waitForURL((u) => !u.searchParams.has("minPrice"));
  expect(new URL(page.url()).searchParams.get("near")).toBe("35.91,31.95");
});

test("building card: the size of a normal card, collapsed, opens only on its toggle", async ({ page }) => {
  await page.goto("/ar/jo/map");
  await waitForMap(page);
  // The map settles its first view and the list reloads once: wait for that before opening a card.
  await expectPinsMatchList(page, "on load");
  const building = page.locator("article[data-group-id]:visible").first();
  const single = page.locator("article[data-listing-id]:visible").first();
  await building.scrollIntoViewIfNeeded();
  // Collapsed by default, and the same width and photo size as a single listing's card.
  await expect(page.locator("[data-building-units]:visible")).toHaveCount(0);
  const [b, s] = [await building.boundingBox(), await single.boundingBox()];
  expect(Math.abs(b!.width - s!.width)).toBeLessThan(2);
  // Every card is 170 px high with a 150 px image; the building card is exactly the same (SPEC §14.3).
  expect(Math.round(b!.height)).toBe(170);
  expect(Math.round(s!.height)).toBe(170);
  const [bi, si] = [await building.locator("div.size-37\\.5").boundingBox(), await single.locator("div.size-37\\.5").boundingBox()];
  expect([Math.round(bi!.width), Math.round(bi!.height)]).toEqual([150, 150]);
  expect([Math.round(si!.width), Math.round(si!.height)]).toEqual([150, 150]);
  // The toggle opens the unit rows below the card in place; a second click closes them.
  const toggle = building.getByRole("button", { expanded: false });
  await toggle.click();
  await expect(page.locator("[data-building-units]:visible")).toHaveCount(1);
  await building.getByRole("button", { expanded: true }).click();
  await expect(page.locator("[data-building-units]:visible")).toHaveCount(0);
});

/**
 * Stable count (SPEC §5.2): the same URL never shows one count and then another. The URL holds the centre and zoom,
 * so the server has to guess the map's size until the browser has told it (cookie `map_size`): on a first visit the
 * count waits for the browser's own view; from then on the server-rendered count is already the browser's.
 */
test("the result count does not change after load", async ({ browser }) => {
  // A screen whose map is not the server's default guess (860×760).
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, locale: "en-US" });
  const page = await context.newPage();
  // Every count the page ever shows, from the first paint on.
  await page.addInitScript(() => {
    const w = window as unknown as { __counts: string[] };
    w.__counts = [];
    const read = () => {
      const text = document.querySelector("[data-results-count]")?.textContent ?? "";
      if (/\d/.test(text) && w.__counts.at(-1) !== text) w.__counts.push(text);
    };
    new MutationObserver(read).observe(document, { subtree: true, childList: true, characterData: true });
    document.addEventListener("DOMContentLoaded", read);
  });
  const counts = () => page.evaluate(() => (window as unknown as { __counts: string[] }).__counts);

  await page.goto("/en/jo/map");
  await waitForMap(page);
  const first = await pinsAndTotal(page);
  expect(first.total).toBeGreaterThan(0);
  expect(await counts(), "first visit: one count only").toHaveLength(1);
  expect((await context.cookies()).find((c) => c.name === "map_size")?.value).toMatch(/^\d+x\d+$/);

  // The same URL again: the server renders the browser's own count, and it stays.
  await page.waitForURL(/lat=/);
  const url = page.url();
  const html = await (await page.request.get(url)).text();
  const served = /data-results-count[^>]*>([^<]*\d[^<]*)</.exec(html)?.[1];
  await page.goto(url);
  await waitForMap(page);
  const again = await pinsAndTotal(page);
  expect(again.total).toBe(first.total);
  expect(served).toContain(String(again.total));
  expect(await counts(), "second visit: one count only").toHaveLength(1);
  await context.close();
});
