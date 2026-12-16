import { expect, test, type Page } from "@playwright/test";
import { e2eDb, expectPinsMatchList, waitForMap } from "./helpers";

/**
 * Switching country (SPEC §2.1, §5.2; the e2e database has Jordan and the test markets Kuwait, Egypt and Germany on).
 * The header's selector: every ordered pair of the four countries — the URL names the new country, the map moves to
 * that country's default view (its settings' centre and zoom), the list and the count are that country's (its
 * currency on the cards, pins = list), no "zoom" message, and the country-dependent filters are reset while the
 * others stay. "Near me": in another active country → that country's map centred on the location; outside every
 * active country → "not available yet" and the page stays; location denied → a notice and nothing changes. The
 * choice is remembered for the entry points (`/en` opens it).
 */

type Slug = "jo" | "kw" | "eg" | "de";
/** The currency as the English price format writes it (the euro as its sign). */
const CURRENCY: Record<Slug, string> = { jo: "JOD", kw: "KWD", eg: "EGP", de: "€" };

/** Every ordered pair of the four countries exactly once (an Eulerian circuit of the complete graph). */
const CIRCUIT: Slug[] = ["jo", "kw", "jo", "eg", "jo", "de", "kw", "eg", "kw", "de", "eg", "de", "jo"];

async function defaultViews(): Promise<Record<Slug, { lng: number; lat: number; zoom: number }>> {
  const rows = (await e2eDb()("countries")
    .whereIn("code", ["JO", "KW", "EG", "DE"])
    .select("code", "default_zoom", e2eDb().raw("ST_X(default_center::geometry) AS lng"), e2eDb().raw("ST_Y(default_center::geometry) AS lat"))) as Array<{
    code: string;
    default_zoom: number;
    lng: string;
    lat: string;
  }>;
  return Object.fromEntries(rows.map((r) => [r.code.trim().toLowerCase(), { lng: Number(r.lng), lat: Number(r.lat), zoom: r.default_zoom }])) as Record<
    Slug,
    { lng: number; lat: number; zoom: number }
  >;
}

/** The map's camera (dev builds expose it as `window.__aqarMap`). */
async function camera(page: Page): Promise<{ lng: number; lat: number; zoom: number }> {
  return page.evaluate(() => {
    const map = (window as Window & { __aqarMap?: { getCenter(): { lng: number; lat: number }; getZoom(): number } }).__aqarMap!;
    const c = map.getCenter();
    return { lng: c.lng, lat: c.lat, zoom: map.getZoom() };
  });
}

async function expectAt(page: Page, view: { lng: number; lat: number; zoom?: number }, step: string, tolerance = 0.05) {
  await expect
    .poll(async () => {
      const c = await camera(page);
      return Math.abs(c.lng - view.lng) < tolerance && Math.abs(c.lat - view.lat) < tolerance && (view.zoom === undefined || Math.abs(c.zoom - view.zoom) < 0.01);
    }, { message: `map view ${step}`, timeout: 30_000 })
    .toBe(true);
}

test("the country selector moves the map, the list and the filters for every pair of countries", async ({ page }) => {
  test.setTimeout(300_000);
  const views = await defaultViews();
  // Rent, 2+ bedrooms, a budget and a price per m²: the budget and price per m² are in the old currency and go.
  await page.goto("/en/jo/map?type=rent&beds=2,3,4,5&minPrice=300&maxPrice=600&ppm2Min=2");
  await waitForMap(page);
  await expectPinsMatchList(page, "Jordan on load");
  const select = page.locator("[data-header-country] select");
  // Only the active countries are offered.
  await expect(select.locator("option")).toHaveCount(4);

  for (let i = 1; i < CIRCUIT.length; i++) {
    const from = CIRCUIT[i - 1]!;
    const to = CIRCUIT[i]!;
    const step = `${from} → ${to}`;
    await select.selectOption(to);
    await page.waitForURL((u) => u.pathname === `/en/${to}/map`);
    await waitForMap(page);
    await expectAt(page, views[to], step);
    // The list and the count are the new country's: pins = list, and the cards are in its currency.
    const total = await expectPinsMatchList(page, step);
    expect(total, step).toBeGreaterThan(0);
    await expect(page.locator("aside article[data-listing-id]").first(), step).toContainText(CURRENCY[to]);
    // No "zoom" message and no "nothing here" card.
    await expect(page.getByText(/Zoom in to see all/)).toHaveCount(0);
    await expect(page.getByText("No properties within the current map with these filters")).toHaveCount(0);
    // Country-dependent filters reset, the others kept; the budget is labelled in the new currency, per month.
    const u = new URL(page.url());
    expect([step, u.searchParams.get("minPrice"), u.searchParams.get("maxPrice"), u.searchParams.get("ppm2Min")]).toEqual([step, null, null, null]);
    expect([step, u.searchParams.get("type"), u.searchParams.get("beds")]).toEqual([step, "rent", "2,3,4,5"]);
    await expect(page.locator('select[name="budget"]')).toHaveAccessibleName(`Rent (${CURRENCY[to]} / month)`);
    await expect(page.locator("[data-header-country] select")).toHaveValue(to);
  }

  // The last choice is remembered: the entry point opens it.
  await page.goto("/en");
  await page.waitForURL((u) => u.pathname === "/en/jo/map");
  await page.locator("[data-header-country] select").selectOption("eg");
  await page.waitForURL((u) => u.pathname === "/en/eg/map");
  await page.goto("/en");
  await page.waitForURL((u) => u.pathname === "/en/eg/map");
  await expect(page.locator("[data-header-country] select")).toHaveValue("eg");
});

test("near me: another active country switches there, an inactive one says so, and denied changes nothing", async ({ page, context }) => {
  const nearMe = page.locator("button:visible", { hasText: /^Near me$/ }).first();

  // In Kuwait City from the Jordan map: Kuwait's map, centred on the location.
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ longitude: 47.978, latitude: 29.376 });
  await page.goto("/en/jo/map");
  await waitForMap(page);
  await expectPinsMatchList(page, "Jordan");
  await nearMe.click();
  await page.waitForURL((u) => u.pathname === "/en/kw/map" && u.searchParams.has("near"));
  await waitForMap(page);
  await expectAt(page, { lng: 47.978, lat: 29.376 }, "near me in Kuwait", 0.05);
  expect(await expectPinsMatchList(page, "near me in Kuwait")).toBeGreaterThan(0);
  await expect(page.locator("aside article[data-listing-id]").first()).toContainText("KWD");
  await expect(page.locator("[data-header-country] select")).toHaveValue("kw");

  // In Riyadh (Saudi Arabia is not active): the message, and the page stays in Kuwait.
  await page.goto("/en/kw/map");
  await waitForMap(page);
  await context.setGeolocation({ longitude: 46.675, latitude: 24.714 });
  await nearMe.click();
  await expect(page.getByTestId("near-unavailable")).toContainText("Aqarest isn't available where you are yet");
  expect(new URL(page.url()).pathname).toBe("/en/kw/map");
  expect(new URL(page.url()).searchParams.get("near")).toBeNull();

  // Location denied: the notice, and nothing changes.
  await context.clearPermissions();
  await page.goto("/en/eg/map");
  await waitForMap(page);
  const before = new URL(page.url()).pathname;
  await nearMe.click();
  await expect(page.getByRole("status").filter({ hasText: "Location access is turned off" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(before);
  expect(new URL(page.url()).searchParams.get("near")).toBeNull();
  await expect(page.locator("[data-header-country] select")).toHaveValue("eg");
});
