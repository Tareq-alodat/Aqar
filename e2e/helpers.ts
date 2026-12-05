import { expect, type Page } from "@playwright/test";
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

/** Pins drawn and the results total on the map page (data attributes), once the list has loaded. */
export async function pinsAndTotal(page: Page): Promise<{ pins: number; total: number; truncated: boolean }> {
  await page.waitForFunction(() => document.querySelector("[data-map-pins]")?.hasAttribute("data-map-total"));
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const el = page.locator("[data-map-pins]");
  return {
    pins: Number(await el.getAttribute("data-map-pins")),
    total: Number(await el.getAttribute("data-map-total")),
    truncated: (await el.getAttribute("data-map-truncated")) !== null,
  };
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
export async function waitForMap(page: Page): Promise<void> {
  await page.waitForSelector("canvas.maplibregl-canvas", { state: "attached", timeout: 60_000 });
}
