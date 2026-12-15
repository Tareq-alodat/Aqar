import { expect, test, type Page } from "@playwright/test";
import { expectPinsMatchList, waitForMap, centreMap, waitForPins } from "./helpers";

/**
 * Journey 6 — an area name in the search box is a jump, not a filter (SPEC §5.6): the map flies to the area, the box is
 * cleared, the breadcrumb and a removable chip «In Irbid» show it; panning away (the view leaves the area) drops it
 * and the results follow the map. A keyword stays a filter. With "search as I move" off the area stays until
 * "Search this area". Pins and list agree throughout.
 */

const box = (page: Page) => page.locator('input[name="q"]:visible').first();
const chip = (page: Page) => page.locator('[data-area-chip="jump"]:visible');
const params = (page: Page) => new URL(page.url()).searchParams;

async function openMap(page: Page) {
  await page.goto("/en/jo/map");
  await waitForMap(page);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await waitForPins(page);
}

async function search(page: Page, text: string) {
  await box(page).fill(text);
  await box(page).press("Enter");
}

/**
 * Drags the map by `dx`, `dy` pixels (one pan step). It grabs the map in its lower part: the empty-map card sits
 * over the middle once the view has no results, and a drag that starts on it does not move the map.
 */
async function pan(page: Page, dx: number, dy: number) {
  await centreMap(page);
  const canvas = (await page.locator("canvas.maplibregl-canvas").first().boundingBox())!;
  const cx = canvas.x + canvas.width / 2;
  const cy = canvas.y + canvas.height * 0.75;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 12 });
  await page.mouse.up();
}

/** Pans toward the south-east until `done()` holds (the jump area is Irbid in the north-west). */
async function panUntil(page: Page, done: () => Promise<boolean>) {
  for (let i = 0; i < 12 && !(await done()); i++) {
    await pan(page, -350, -250);
    await page.waitForTimeout(500);
  }
}

test("an area name is a jump: the box is cleared, the chip and breadcrumb show it, panning away drops it", async ({ page }) => {
  await openMap(page);
  await search(page, "Irbid");
  await expect(chip(page)).toContainText("In Irbid");
  expect(params(page).get("area")).not.toBeNull();
  expect(params(page).get("aj")).toBe("1");
  expect(params(page).get("q")).toBeNull();
  await expect(box(page)).toHaveValue("");
  await expect(page.getByRole("navigation", { name: "Location in view" })).toContainText("Irbid");
  const inIrbid = await expectPinsMatchList(page, "Irbid after the jump");
  expect(inIrbid).toBeGreaterThan(0);

  // A small pan inside the area keeps it.
  await pan(page, 40, 30);
  await page.waitForTimeout(1200);
  await expect(chip(page)).toBeVisible();
  expect(params(page).get("area")).not.toBeNull();

  // Panning away until the view leaves Irbid drops the area; the results follow the map.
  await panUntil(page, async () => params(page).get("area") === null);
  expect(params(page).get("area")).toBeNull();
  expect(params(page).get("aj")).toBeNull();
  await expect(chip(page)).toHaveCount(0);
  const after = await expectPinsMatchList(page, "after panning away from Irbid");
  expect(after).not.toBe(inIrbid);
});

test("an exact area name typed in Arabic is a jump too, a suggestion pick is always one, a keyword stays a filter", async ({ page }) => {
  await openMap(page);
  await search(page, "اربد");
  await expect(chip(page)).toBeVisible({ timeout: 30_000 });
  expect(params(page).get("q")).toBeNull();

  // A keyword (not an area name) filters and stays in the box through a pan.
  await page.goto("/en/jo/map");
  await waitForMap(page);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await search(page, "villa");
  await expect.poll(() => params(page).get("q")).toBe("villa");
  expect(params(page).get("area")).toBeNull();
  await pan(page, -200, -100);
  await page.waitForTimeout(1200);
  expect(params(page).get("q")).toBe("villa");
  await expect(box(page)).toHaveValue("villa");
  await expectPinsMatchList(page, "keyword after a pan");

  // The same word as an explicit keyword: the area name stays a filter when the user chooses that option.
  await box(page).fill("Irbid");
  await page.getByRole("option", { name: /Search properties for/ }).click();
  await expect.poll(() => params(page).get("q")).toBe("Irbid");
  expect(params(page).get("area")).toBeNull();
});

test("with 'search as I move' off, the jump area stays until 'Search this area'", async ({ page }) => {
  await openMap(page);
  await search(page, "Irbid");
  await expect(chip(page)).toBeVisible();
  await expectPinsMatchList(page, "Irbid after the jump");
  await page.locator('input[name="searchAsMove"]:visible').first().uncheck();
  await panUntil(page, async () => (await page.locator("[data-stale-results]:visible").count()) > 0);
  await expect(page.locator("[data-stale-results]:visible")).toHaveCount(1);
  // Moved away, but the area (and its results) stay: nothing changes behind the user's back.
  await expect(chip(page)).toBeVisible();
  expect(params(page).get("area")).not.toBeNull();
  await page.locator("[data-stale-results]:visible").first().click();
  await expect(chip(page)).toHaveCount(0);
  expect(params(page).get("area")).toBeNull();
  await expectPinsMatchList(page, "after Search this area");
});

test("panning away at once, while the first request may still be in flight, settles with pins = list", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openMap(page);
  await search(page, "Irbid");
  await expect(chip(page)).toBeVisible();
  // Straight away, without waiting for the results.
  for (let i = 0; i < 4; i++) await pan(page, -400, -250);
  await page.waitForTimeout(1500);
  // The chip and the URL agree, whichever way the pan went, and the pins match the list once settled.
  const hasArea = params(page).get("area") !== null;
  expect(await chip(page).count() > 0).toBe(hasArea);
  await expectPinsMatchList(page, "after an immediate pan");
  expect(errors).toEqual([]);
});
