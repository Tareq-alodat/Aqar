import { expect, test, type Page } from "@playwright/test";
import { openMenu, waitForMap, waitHydrated } from "./helpers";

/**
 * Journey 7 — the shell and the discovery page (SPEC §14.7, §14.12, the warm direction): the white header in /ar and
 * /en (dir, logo link, country, language globe, theme, "List your property"); the discovery page's hero, map and
 * results with the footer below; at phone width a 60 px header with the logo and country at the start and the menu
 * and the bell and menu at the end (Explore properties, the globe, "List your property" and sign in inside it), the map before the list, no photo in the hero,
 * and no horizontal overflow at 390 px.
 */

const PHONE = { width: 390, height: 844 };
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const lang of ["ar", "en"] as const) {
  const other = lang === "ar" ? "en" : "ar";
  const dir = lang === "ar" ? "rtl" : "ltr";
  const menuLabel = lang === "ar" ? "القائمة" : "Menu";

  test(`desktop header and discovery page in /${lang}: dir, logo, country, globe, theme, List your property; hero, map, results, footer`, async ({ page }) => {
    await page.goto(`/${lang}/jo/map`);
    await waitForMap(page);
    await expect(page.locator("html")).toHaveAttribute("dir", dir);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);

    const header = page.locator("header").first();
    await expect(header).toBeVisible();
    expect(Math.round((await header.boundingBox())!.height)).toBe(74);
    const logo = header.locator(`a[href="/${lang}/jo/map"]`).first();
    await expect(logo).toBeVisible();
    await expect(header.locator("[data-header-country]")).toContainText(lang === "ar" ? "الأردن" : "Jordan");
    await expect(header.locator("[data-header-add]")).toBeVisible();
    // The globe: an icon only, named after the other language, to the same page.
    const globe = header.locator("[data-header-language]");
    await expect(globe).toHaveAttribute("href", new RegExp(`^/${other}/jo/map`));
    await expect(globe).toHaveText("");
    await expect(header.getByRole("button", { name: /dark|light|داكن|فاتح/i })).toBeVisible();
    // The menu button is for phones only.
    await expect(header.getByRole("button", { name: menuLabel, exact: true })).toBeHidden();

    // The logo sits at the start edge, the controls at the end (RTL mirrors them).
    const l = (await logo.boundingBox())!;
    const add = (await header.locator("[data-header-add]").boundingBox())!;
    expect(l.x < add.x).toBe(lang === "en");

    // The hero names the country; the map is on the left of the results in both languages; the footer follows.
    await expect(page.locator("#discover-title")).toBeVisible();
    await expect(page.locator("section[aria-labelledby=discover-title]")).toContainText(lang === "ar" ? "الأردن" : "Jordan");
    const map = (await page.locator("[data-map-pins]").boundingBox())!;
    const list = (await page.locator("[data-list-head]").boundingBox())!;
    expect(map.x).toBeLessThan(list.x);
    // The map and the results panel: one height, the viewport less the header (74 px) and 32 px, at least 640 px.
    const vh = page.viewportSize()!.height;
    expect(Math.round(map.height)).toBe(Math.max(640, vh - 74 - 32));
    const panel = (await page.locator("aside").filter({ has: page.locator("[data-list-head]") }).boundingBox())!;
    expect(Math.round(panel.height)).toBe(Math.round(map.height));
    await expect(page.locator("footer")).toBeVisible();
    expect(await overflow(page)).toBe(0);
  });

  test(`the footer shows on other pages in /${lang}, and the language and theme switches work`, async ({ page }) => {
    await page.goto(`/${lang}/login`);
    await expect(page.locator("footer")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", dir);
    // Hydrated first, so the click goes through the fetcher (the plain-form path is the JavaScript-off test below).
    await waitHydrated(page);
    // Theme: the toggle flips the class on <html>.
    const before = await page.locator("html").getAttribute("class");
    await page.locator("header").getByRole("button", { name: /dark|light|داكن|فاتح/i }).first().click();
    await expect.poll(() => page.locator("html").getAttribute("class")).not.toBe(before);
    // Language: the globe goes to the same page in the other language, with the other direction.
    await page.locator("header [data-header-language]").click();
    await page.waitForURL(new RegExp(`/${other}/login`));
    await expect(page.locator("html")).toHaveAttribute("dir", other === "ar" ? "rtl" : "ltr");
  });

  test.describe(`JavaScript off, /${lang}`, () => {
    test.use({ javaScriptEnabled: false });

    test("the theme toggle is a plain form POST that comes back to the same page with the theme changed", async ({ page }) => {
      await page.goto(`/${lang}/login`);
      const before = (await page.locator("html").getAttribute("class")) ?? "";
      const wasDark = /\bdark\b/.test(before);
      await page.locator("header").getByRole("button", { name: /dark|light|داكن|فاتح/i }).first().click();
      await page.waitForURL(new RegExp(`/${lang}/login$`));
      await expect(page.locator("body")).not.toContainText('{"ok":true}');
      const after = (await page.locator("html").getAttribute("class")) ?? "";
      expect(/\bdark\b/.test(after)).toBe(!wasDark);
    });
  });

  test.describe(`phone width, /${lang}`, () => {
    test.use({ viewport: PHONE });

    test("the discovery page: a 60 px header with the menu, no hero photo, the map before the list, no horizontal overflow", async ({ page }) => {
      await page.goto(`/${lang}/jo/map`);
      await waitForMap(page);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);
      const header = page.locator("header").first();
      expect(Math.round((await header.boundingBox())!.height)).toBe(60);
      // Logo and country together at the start, the menu button at the far end (the bell too, when signed in).
      await expect(header.locator("[data-header-country]")).toBeVisible();
      await expect(header.locator("[data-header-add]")).toBeHidden();
      await expect(header.locator("[data-header-language]")).toBeHidden();
      const menu = header.getByRole("button", { name: menuLabel, exact: true });
      await expect(menu).toBeVisible();
      const logo = (await header.locator(`a[href="/${lang}/jo/map"]`).first().boundingBox())!;
      const m = (await menu.boundingBox())!;
      expect(logo.x < m.x).toBe(lang === "en");
      // The menu button is a 44 px touch target.
      expect(m.height).toBeGreaterThanOrEqual(43.5);

      // No photo; the heading and filters stay on the page background; the map comes first.
      await expect(page.locator("section[aria-labelledby=discover-title] img")).toBeHidden();
      await expect(page.locator("#discover-title")).toBeVisible();
      const map = (await page.locator("[data-map-pins]").boundingBox())!;
      const list = (await page.locator("[data-list-head]").boundingBox())!;
      expect(map.y + map.height).toBeLessThanOrEqual(list.y);
      expect(await overflow(page)).toBe(0);

      // The menu: Explore properties, the globe, "List your property" and sign in; Escape closes it.
      const panel = await openMenu(page);
      await expect(panel.locator("[data-menu-explore]")).toBeVisible();
      await expect(panel.locator("[data-menu-language]")).toHaveAttribute("href", new RegExp(`^/${other}/jo/map`));
      await expect(panel.locator("[data-menu-add]")).toBeVisible();
      await expect(panel.locator("[data-menu-login]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    });

    test("other pages: no horizontal overflow, the menu holds List your property, the footer shows", async ({ page }) => {
      for (const p of [`/${lang}/login`, `/${lang}/register`, `/${lang}/terms/commission`]) {
        await page.goto(p);
        expect(await overflow(page), p).toBe(0);
        await expect(page.locator("footer"), p).toBeVisible();
        const panel = await openMenu(page);
        await expect(panel.locator("[data-menu-add]"), p).toBeVisible();
        await page.keyboard.press("Escape");
      }
    });
  });
}
