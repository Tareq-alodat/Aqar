import { expect, type Locator, type Page } from "@playwright/test";
import knexFactory, { type Knex } from "knex";
import config from "../knexfile";
import { e2eDatabaseUrl } from "./database";

/** Helpers for the core journeys (docs/architecture/modules.md §6.1). */

let db: Knex | null = null;
/** The journeys' database, for checking what the pages did (read-only use). */
export function e2eDb(): Knex {
  db ??= knexFactory({ ...config, connection: e2eDatabaseUrl(), pool: { min: 0, max: 2 } });
  return db;
}

/** Signs in through the dev quick-login panel (localhost only) and waits until the login page is left. */
export async function quickLogin(page: Page, email: string, lang: "ar" | "en" = "en"): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`/${lang}/login`);
  const panel = page.locator("[data-dev-quick-login]");
  await expect(panel).toBeVisible();
  // The panel's buttons work once the page has hydrated: a click on the server-rendered HTML does nothing.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const button = panel.getByRole("button", { name: new RegExp(email.replace(/[.@]/g, "\\$&")) });
  for (let attempt = 0; attempt < 3; attempt++) {
    await button.click();
    try {
      await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 10_000 });
      return;
    } catch {
      // not hydrated yet: click again
    }
  }
  throw new Error(`quick login as ${email} did not leave the login page`);
}

/** Waits until React has hydrated the page (it puts its props on the DOM nodes it manages): before that, clicks do nothing. */
export async function waitHydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const el = document.querySelector("header, main");
    return el !== null && Object.keys(el).some((k) => k.startsWith("__reactProps"));
  });
}

/**
 * Opens the phone header's menu and returns its panel. A click before the page has hydrated does nothing, so it
 * clicks again until the button says it is expanded (the way `quickLogin` does).
 */
export async function openMenu(page: Page): Promise<Locator> {
  await waitHydrated(page);
  const trigger = page.locator("header").first().getByRole("button", { name: /^(Menu|القائمة)$/ });
  for (let attempt = 0; attempt < 4; attempt++) {
    if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    try {
      await expect(trigger).toHaveAttribute("aria-expanded", "true", { timeout: 2_500 });
      return page.locator(`#${await trigger.getAttribute("aria-controls")}`);
    } catch {
      // not hydrated yet: click again
    }
  }
  throw new Error("the header menu did not open");
}

/**
 * Pins drawn and the results total on the map page (data attributes), once the list has loaded. The three values are
 * read in one step in the page, at a moment the total is there: the page drops `data-map-total` while the list
 * reloads (e.g. when the map reports its real view after load), so a total read after a separate wait could find no
 * attribute and turn `null` into 0.
 */
export async function pinsAndTotal(page: Page): Promise<{ pins: number; total: number; truncated: boolean }> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const read = await page.waitForFunction(() => {
    const el = document.querySelector("[data-map-pins]");
    const total = el?.getAttribute("data-map-total");
    if (!el || total === null || total === undefined) return null;
    return { pins: Number(el.getAttribute("data-map-pins")), total: Number(total), truncated: el.hasAttribute("data-map-truncated") };
  });
  return (await read.jsonValue())!;
}

/**
 * Pins drawn equal the list total (unless truncated), once loading has settled: the first paint has the
 * server-rendered list before the map has fetched its pins, so the counts are read until they hold still.
 */
export async function expectPinsMatchList(page: Page, step: string): Promise<number> {
  let last = "";
  let same = 0;
  let c = await pinsAndTotal(page);
  for (let i = 0; i < 40 && same < 3; i++) {
    await page.waitForTimeout(250);
    c = await pinsAndTotal(page);
    const key = `${c.pins}/${c.total}`;
    same = key === last ? same + 1 : 0;
    last = key;
  }
  if (!c.truncated) expect(c.pins, `pins vs list ${step}`).toBe(c.total);
  return c.total;
}

/** The map canvas is rendered (MapLibre loads on the client only). */
/** The map sits below the discovery hero (SPEC §14.12): scroll it to the middle of the viewport before mouse work on it. */
export async function centreMap(page: Page): Promise<void> {
  await page.locator("[data-map-pins]").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
}

export async function waitForMap(page: Page): Promise<void> {
  await page.waitForSelector("canvas.maplibregl-canvas", { state: "attached", timeout: 60_000 });
}

/** A pin feature of the map's `aqar-points` source, as the tests read it. */
export type PinFeature = { at: [number, number]; properties: Record<string, unknown> };

/**
 * The pins' features once the first search has drawn some (dev builds expose the map as `window.__aqarMap`; the
 * source exists from the map's load, the pins arrive with the first search). Polled from the test with
 * `page.evaluate`, which awaits the page's promise: `page.waitForFunction` does not, so an async predicate is
 * truthy at once and hands back whatever its first call found, often nothing yet.
 */
export async function waitForPins(page: Page): Promise<PinFeature[]> {
  let pins: PinFeature[] = [];
  await expect
    .poll(
      async () => {
        pins = await page.evaluate(async () => {
          type Data = { features: Array<{ geometry: { coordinates: [number, number] }; properties: Record<string, unknown> | null }> };
          const map = (window as Window & { __aqarMap?: { getSource(id: string): { getData(): Promise<Data> } | undefined } }).__aqarMap;
          const data = await map?.getSource("aqar-points")?.getData();
          return (data?.features ?? []).map((f) => ({ at: f.geometry.coordinates, properties: f.properties ?? {} }));
        });
        return pins.length;
      },
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
  return pins;
}
