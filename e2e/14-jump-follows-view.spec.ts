import { expect, test, type Page } from "@playwright/test";
import { e2eDb, waitForMap, waitForPins, waitHydrated } from "./helpers";

/**
 * Journey 14 — the governorate/city dropdowns follow the map (SPEC §5.2): with no area filter they show the
 * governorate and city of the view's address path, the same place as the breadcrumb in the results head, without
 * setting a filter; a country-wide view shows "All governorates". Only a choice in the dropdown sets `area=`.
 */

type MapHandle = {
  jumpTo(o: { center: [number, number]; zoom: number }): void;
};
type Win = Window & { __aqarMap?: MapHandle };

test.use({ viewport: { width: 1366, height: 768 } });

const governorate = (page: Page) =>
  page.locator('select[name="jumpGovernorate"]:visible').first();
const city = (page: Page) =>
  page.locator('select[name="jumpCity"]:visible').first();
const crumb = (page: Page) =>
  page.getByRole("navigation", { name: "الموقع المعروض" });
const params = (page: Page) => new URL(page.url()).searchParams;
const selectedText = (select: ReturnType<typeof governorate>) =>
  select.evaluate(
    (s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? "",
  );
const jumpMap = (page: Page, center: [number, number], zoom: number) =>
  page.evaluate(
    ([center, zoom]) =>
      (window as Win).__aqarMap!.jumpTo({
        center: center as [number, number],
        zoom: zoom as number,
      }),
    [center, zoom] as const,
  );

test("the dropdowns show the view's governorate like the breadcrumb, without filtering; a choice filters", async ({
  page,
}) => {
  const db = e2eDb();
  const area = (level: string, nameEn: string) =>
    db("admin_areas")
      .where({ country_code: "JO", level, name_en: nameEn })
      .first(
        "id",
        "name_ar",
        db.raw("ST_X(centroid::geometry) AS lng"),
        db.raw("ST_Y(centroid::geometry) AS lat"),
      ) as Promise<{ id: number; name_ar: string; lng: number; lat: number }>;
  const [amman, irbid, abdoun] = await Promise.all([
    area("governorate", "Amman"),
    area("governorate", "Irbid"),
    area("area", "Abdoun"),
  ]);

  await page.goto("/ar/jo/map");
  await waitForMap(page);
  await waitHydrated(page);
  await waitForPins(page);

  // An area name in the search box (a jump to Abdoun): the dropdown shows Amman, like the breadcrumb.
  const box = page.locator('input[name="q"]:visible').first();
  await box.fill(abdoun.name_ar);
  await box.press("Enter");
  await expect(page.locator('[data-area-chip="jump"]:visible')).toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => selectedText(governorate(page))).toBe(amman.name_ar);
  await expect(crumb(page)).toContainText(amman.name_ar);

  // Back out to the whole of Jordan: the jump is dropped and the dropdown reads "All governorates", the breadcrumb
  // only the country.
  await jumpMap(page, [36.6, 31.2], 6.5);
  await expect.poll(() => params(page).get("area")).toBeNull();
  await expect.poll(() => selectedText(governorate(page))).toBe("كل المحافظات");
  await expect(crumb(page)).toHaveText("الأردن");

  // Zoomed into Abdoun with no filter (as after a keyword search, drawing or near me): the dropdowns show Amman and
  // the breadcrumb ends at the same place, and no filter is applied.
  await jumpMap(page, [Number(abdoun.lng), Number(abdoun.lat)], 15);
  await expect.poll(() => selectedText(governorate(page))).toBe(amman.name_ar);
  await expect(city(page)).toBeVisible();
  await expect(crumb(page)).toContainText(amman.name_ar);
  await page.waitForTimeout(800);
  expect(params(page).get("area")).toBeNull();
  await page.screenshot({ path: "test-results/jump-follows-view-ar-1366.png" });

  // Choosing Irbid in the dropdown applies the area filter.
  await governorate(page).selectOption(String(irbid.id));
  await page.waitForURL(new RegExp(`area=${irbid.id}`));
  await expect.poll(() => selectedText(governorate(page))).toBe(irbid.name_ar);
});
