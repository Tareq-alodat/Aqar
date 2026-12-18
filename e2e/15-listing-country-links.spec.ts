import { expect, test, type Page } from "@playwright/test";
import { e2eDb, waitForMap, waitForPins, waitHydrated } from "./helpers";

/**
 * Journey 15 — a listing's links follow its own country (SPEC §2.1, §10): a Kuwait listing's breadcrumb starts at
 * "الكويت" and its area link opens Kuwait's map (header الكويت, that area's results, the governorate dropdown on its
 * governorate). A map link whose `area=` belongs to another active country is sent to that country's map with the
 * same query, never an empty map.
 */

test.use({ viewport: { width: 1366, height: 768 } });

type Area = { id: number; parent_id: number | null; level: string; name_ar: string };

/** A published Kuwait listing whose area sits under a governorate, with its path from the top. */
async function kuwaitListing(): Promise<{ id: number; path: Area[] }> {
  const db = e2eDb();
  const rows = (await db.raw(
    `SELECT l.id, p.admin_area_id
       FROM listings l JOIN properties p ON p.id = l.property_id
       JOIN admin_areas a ON a.id = p.admin_area_id
      WHERE l.status = 'published' AND p.country_code = 'KW' AND a.parent_id IS NOT NULL
      ORDER BY l.id LIMIT 1`,
  )) as { rows: Array<{ id: number; admin_area_id: number }> };
  const row = rows.rows[0]!;
  const path: Area[] = [];
  let id: number | null = row.admin_area_id;
  while (id !== null) {
    const a = (await db("admin_areas").where({ id }).first("id", "parent_id", "level", "name_ar")) as Area;
    path.unshift(a);
    id = a.parent_id;
  }
  return { id: row.id, path };
}

const governorate = (page: Page) => page.locator('select[name="jumpGovernorate"]:visible').first();
const selectedText = (page: Page) => governorate(page).evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? "");

test("a Kuwait listing's breadcrumb opens Kuwait's map on its area", async ({ page }) => {
  const { id, path } = await kuwaitListing();
  const area = path.at(-1)!;
  const gov = path.find((a) => a.level === "governorate") ?? path[0]!;

  await page.goto(`/ar/property/${id}`);
  const crumb = page.getByRole("navigation", { name: "الموقع" });
  await expect(crumb.locator("[data-breadcrumb-country]")).toHaveText("الكويت");
  await expect(crumb.locator("[data-breadcrumb-country]")).toHaveAttribute("href", "/ar/kw/map");
  // Every area link and "view on map" name Kuwait.
  for (const href of await crumb.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) expect(href).toMatch(/^\/ar\/kw\/map/);
  for (const href of await page.getByRole("link", { name: "عرض على الخريطة" }).evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))
    expect(href).toMatch(/^\/ar\/kw\/map\?lat=/);
  // The header's logo opens the listing's market too.
  await expect(page.locator("header a[aria-label]").first()).toHaveAttribute("href", "/ar/kw/map");

  await waitHydrated(page);
  await crumb.getByRole("link", { name: area.name_ar, exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/ar/kw/map" && u.searchParams.get("area") === String(area.id));
  await waitForMap(page);
  await expect(page.locator("[data-header-country] select")).toHaveValue("kw");
  await waitForPins(page);
  await expect(page.locator("aside article[data-listing-id]").first()).toBeVisible();
  await expect(page.getByText("لا توجد عقارات في هذه المنطقة")).toHaveCount(0);
  await expect.poll(() => selectedText(page)).toBe(gov.name_ar);
});

test("a map link with another country's area goes to that country's map with the same query", async ({ page }) => {
  const { path } = await kuwaitListing();
  const area = path.at(-1)!;
  await page.goto(`/ar/jo/map?area=${area.id}&type=sale`);
  await page.waitForURL((u) => u.pathname === "/ar/kw/map");
  const params = new URL(page.url()).searchParams;
  expect(params.get("area")).toBe(String(area.id));
  expect(params.get("type")).toBe("sale");
  await waitForMap(page);
  await expect(page.locator("[data-header-country] select")).toHaveValue("kw");
});
