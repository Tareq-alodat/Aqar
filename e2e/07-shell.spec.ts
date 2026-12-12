import { expect, test, type Page } from "@playwright/test";
import { openMenu, waitForMap, waitHydrated } from "./helpers";

/**
 * Journey 7 — the shell (SPEC §14.7, UI-1b): the header and navigation in /ar and /en (dir, logo link, language
 * switch, theme toggle, Add listing), the map page's full-height layout, the bottom nav and the header without
 * duplicates at phone width, the footer off the map and on other pages, and no horizontal overflow at 390 px.
 */

const PHONE = { width: 390, height: 844 };
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const verticalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

for (const lang of ["ar", "en"] as const) {
  const other = lang === "ar" ? "en" : "ar";
  const dir = lang === "ar" ? "rtl" : "ltr";

  test(`desktop header and nav in /${lang}: dir, logo, language, theme, Add listing; the map fills the viewport without a footer`, async ({ page }) => {
    await page.goto(`/${lang}/jo/map`);
    await waitForMap(page);
    await expect(page.locator("html")).toHaveAttribute("dir", dir);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);

    const header = page.locator("header").first();
    await expect(header).toBeVisible();
    expect(Math.round((await header.boundingBox())!.height)).toBe(64);
    await expect(header.locator(`a[href="/${lang}/jo/map"]`)).toBeVisible();
    await expect(header.locator("[data-header-add]")).toBeVisible();
    await expect(header.locator("[data-header-language]")).toHaveAttribute("href", new RegExp(`^/${other}/jo/map`));
    await expect(header.getByRole("button", { name: /dark|light|داكن|فاتح/i })).toBeVisible();

    // The logo sits at the start edge, the controls at the end (RTL mirrors them).
    const logo = (await header.locator(`a[href="/${lang}/jo/map"]`).boundingBox())!;
    const add = (await header.locator("[data-header-add]").boundingBox())!;
    expect(logo.x < add.x).toBe(lang === "en");

    // Full height: no page scroll, no footer, no bottom nav at desktop width.
    expect(await verticalOverflow(page)).toBeLessThanOrEqual(1);
    await expect(page.locator("footer")).toHaveCount(0);
    await expect(page.locator("nav.lg\\:hidden")).toBeHidden();
    expect(await overflow(page)).toBe(0);
  });

  test(`the footer shows on other pages in /${lang}, and the language and theme switches work`, async ({ page }) => {
    await page.goto(`/${lang}/login`);
    await expect(page.locator("footer")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", dir);
    // Hydrated first: before that the toggle's form is a plain POST to /theme and the page ends on its JSON answer.
    await waitHydrated(page);
    // Theme: the toggle flips the class on <html>.
    const before = await page.locator("html").getAttribute("class");
    await page.locator("header").getByRole("button", { name: /dark|light|داكن|فاتح/i }).click();
    await expect.poll(() => page.locator("html").getAttribute("class")).not.toBe(before);
    // Language: the link goes to the same page in the other language, with the other direction.
    await page.locator("header [data-header-language]").click();
    await page.waitForURL(new RegExp(`/${other}/login`));
    await expect(page.locator("html")).toHaveAttribute("dir", other === "ar" ? "rtl" : "ltr");
  });

  test.describe(`phone width, /${lang}`, () => {
    test.use({ viewport: PHONE });

    test("the map page: a 56 px header without duplicates, the bottom nav, full height, no horizontal overflow", async ({ page }) => {
      await page.goto(`/${lang}/jo/map`);
      await waitForMap(page);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);
      const header = page.locator("header").first();
      expect(Math.round((await header.boundingBox())!.height)).toBe(56);
      // The bottom nav has Add and Account, so the header drops its own (no duplicate controls).
      await expect(header.locator("[data-header-add]")).toBeHidden();
      const nav = page.locator("nav.lg\\:hidden");
      await expect(nav).toBeVisible();
      const items = nav.locator("a");
      await expect(items).toHaveCount(3);
      for (let i = 0; i < 3; i++) expect((await items.nth(i).boundingBox())!.height, `nav item ${i}`).toBeGreaterThanOrEqual(44);
      // The nav is at the bottom of the screen and the page does not scroll.
      const navBox = (await nav.boundingBox())!;
      expect(Math.round(navBox.y + navBox.height)).toBe(PHONE.height);
      expect(await verticalOverflow(page)).toBeLessThanOrEqual(1);
      expect(await overflow(page)).toBe(0);
      // Header touch targets are at least 44 px (the logo, the menu; the bell when signed in).
      const controls = await header.locator("a:visible, button:visible").all();
      expect(controls.length).toBeGreaterThanOrEqual(2);
      for (const el of controls) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    });

    test("other pages: no horizontal overflow; Add listing is a menu row (no amber button in the header); the footer shows", async ({ page }) => {
      for (const p of [`/${lang}/login`, `/${lang}/register`, `/${lang}/terms/commission`]) {
        await page.goto(p);
        expect(await overflow(page), p).toBe(0);
        // The phone header has no Add button; the bottom nav is on the map page only, so the menu has the link.
        await expect(page.locator("header [data-header-add]"), p).toBeHidden();
        await openMenu(page);
        await expect(page.locator("header [data-menu-add]"), p).toBeVisible();
        await expect(page.locator("footer"), p).toBeVisible();
      }
    });
  });
}
