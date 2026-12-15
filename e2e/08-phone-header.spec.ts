import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openMenu, quickLogin, waitForMap, waitHydrated } from "./helpers";

/**
 * Journey 8 — the phone header (SPEC §14.7, UI-1d, the warm direction): below md the 60 px bar holds the lockup (the
 * full wordmark) and the country at the start, and the notifications bell (signed in) and one menu button at the end;
 * everything else is in the menu. At 390 and 360 px, in /ar and
 * /en, signed in and out, light and dark: no horizontal overflow, nothing overlapping or clipped in the header, 44 px
 * touch targets, and the staging strip above the header (in the flow, never overlaying it).
 */

const WIDTHS = [390, 360] as const;
const HEIGHT = 780;
/** The `theme` cookie value of "dark" (React Router's cookie encoding); light is the default, so no cookie. */
const DARK_COOKIE = "ImRhcmsi";
const MENU = /^(Menu|القائمة)$/;

const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const overflowY = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

async function setTheme(page: Page, theme: "light" | "dark") {
  if (theme === "dark") await page.context().addCookies([{ name: "theme", value: DARK_COOKIE, domain: "localhost", path: "/" }]);
  else await page.context().clearCookies({ name: "theme" });
}

interface Box {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxesOf(locator: Locator): Promise<Box[]> {
  const out: Box[] = [];
  for (const el of await locator.all()) {
    const b = (await el.boundingBox())!;
    out.push({ name: (await el.getAttribute("aria-label")) ?? (await el.innerText()).trim().slice(0, 20), ...b });
  }
  return out;
}

const overlaps = (a: Box, b: Box) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;

/** The phone header's invariants at the current viewport. */
async function expectPhoneHeader(page: Page, where: string, signedIn: boolean, lang: "ar" | "en") {
  const vw = page.viewportSize()!.width;
  expect(await overflowX(page), `${where}: no horizontal overflow`).toBe(0);
  const header = page.locator("header").first();
  const hb = (await header.boundingBox())!;
  expect(Math.round(hb.height), `${where}: 60 px bar`).toBe(60);
  expect(Math.round(hb.x), where).toBe(0);
  expect(Math.round(hb.width), where).toBe(vw);

  // Only the logo, the bell (signed in) and the menu are links or buttons in the bar (the country is a label here:
  // one live market).
  if (/\/jo\//.test(page.url())) await expect(header.locator("[data-header-country]"), where).toBeVisible();
  const controls = await boxesOf(header.locator("a:visible, button:visible"));
  expect(controls.map((c) => c.name).length, `${where}: ${controls.map((c) => c.name).join(" | ")}`).toBe(signedIn ? 3 : 2);
  for (const c of controls) {
    expect(c.x, `${where}: ${c.name} inside the screen (start)`).toBeGreaterThanOrEqual(0);
    expect(c.x + c.width, `${where}: ${c.name} inside the screen (end)`).toBeLessThanOrEqual(vw + 0.5);
    expect(c.y, `${where}: ${c.name} inside the bar`).toBeGreaterThanOrEqual(hb.y - 0.5);
    expect(c.y + c.height, `${where}: ${c.name} inside the bar`).toBeLessThanOrEqual(hb.y + hb.height + 0.5);
    expect(c.height, `${where}: ${c.name} 44 px target`).toBeGreaterThanOrEqual(43.5);
    expect(c.width, `${where}: ${c.name} 44 px target`).toBeGreaterThanOrEqual(43.5);
  }
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) expect(overlaps(controls[i]!, controls[j]!), `${where}: ${controls[i]!.name} overlaps ${controls[j]!.name}`).toBe(false);

  // The logo at the inline-start edge, the controls at the inline-end edge (RTL mirrors them), the lockup whole.
  const logo = controls.find((c) => c.name.startsWith("Aqarest"))!;
  const menu = controls.find((c) => MENU.test(c.name))!;
  expect(logo.x < menu.x, `${where}: logo before the menu`).toBe(lang === "en");
  const lockup = header.locator(`a[href="/${lang}/jo/map"][aria-label]`);
  await expect(lockup.getByText("Aqar", { exact: false }).first()).toBeVisible();
  await expect(lockup.getByText("شركة الذكاء العقاري")).toBeVisible();
  for (const part of await lockup.locator("span:visible").all()) {
    const b = (await part.boundingBox())!;
    expect(b.x, `${where}: lockup text not clipped`).toBeGreaterThanOrEqual(logo.x - 0.5);
    expect(b.x + b.width, `${where}: lockup text not clipped`).toBeLessThanOrEqual(logo.x + logo.width + 0.5);
  }
  expect(await lockup.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${where}: lockup fits its link`).toBe(true);

  // Moved into the menu: the desktop controls are not in the bar.
  await expect(header.locator("[data-header-add]:visible, [data-header-language]:visible"), where).toHaveCount(0);
  await expect(header.getByRole("button", { name: /dark|light|داكن|فاتح/i }), where).toHaveCount(0);
}

for (const lang of ["ar", "en"] as const) {
  const dir = lang === "ar" ? "rtl" : "ltr";

  test.describe(`phone header, /${lang}`, () => {
    test(`signed out: the bar holds the logo and one menu, at 390 and 360 px, light and dark (map and other pages)`, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT });
        for (const theme of ["light", "dark"] as const) {
          await page.context().clearCookies();
          await setTheme(page, theme);
          await page.goto(`/${lang}/terms/commission`);
          await expect(page.locator("html")).toHaveAttribute("dir", dir);
          await expect(page.locator("html")).toHaveClass(new RegExp(theme));
          await expectPhoneHeader(page, `${width}px ${theme} terms`, false, lang);
          if (theme === "light") {
            await page.goto(`/${lang}/jo/map`);
            await waitForMap(page);
            await expectPhoneHeader(page, `${width}px ${theme} map`, false, lang);
          }
        }
      }
    });

    test(`signed in: the bar holds the logo, the bell and one menu, at 390 and 360 px, light and dark`, async ({ page }) => {
      await quickLogin(page, "owner1@aqar.test", lang);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT });
        for (const theme of ["light", "dark"] as const) {
          await setTheme(page, theme);
          await page.goto(`/${lang}/terms/commission`);
          await expectPhoneHeader(page, `${width}px ${theme} terms (owner)`, true, lang);
          await expect(page.locator("header [data-header-bell]:visible")).toHaveCount(1);
          if (theme === "light") {
            await page.goto(`/${lang}/jo/map`);
            await waitForMap(page);
            await expectPhoneHeader(page, `${width}px ${theme} map (owner)`, true, lang);
          }
        }
      }
    });

    test(`the menu: opens under the bar inside the screen, holds the moved controls, closes on Escape, outside click and navigation`, async ({ page }) => {
      await page.setViewportSize({ width: 360, height: HEIGHT });
      await page.goto(`/${lang}/terms/commission`);
      const header = page.locator("header").first();
      const trigger = header.getByRole("button", { name: MENU });
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      const panel = await openMenu(page);
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();
      // Signed out: explore, add, language, theme, log in. Each row is a 44 px target inside the screen, below the bar.
      for (const row of ["[data-menu-explore]", "[data-menu-add]", "[data-menu-language]", "[data-menu-login]"]) await expect(panel.locator(row), row).toBeVisible();
      await expect(panel.getByRole("button", { name: /dark|light|داكن|فاتح/i })).toBeVisible();
      const rows = await boxesOf(panel.locator("a:visible, button:visible"));
      expect(rows.length).toBe(5);
      const hb = (await header.boundingBox())!;
      for (const r of rows) {
        expect(r.height, r.name).toBeGreaterThanOrEqual(43.5);
        expect(r.x, r.name).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width, r.name).toBeLessThanOrEqual(360 + 0.5);
        expect(r.y, r.name).toBeGreaterThanOrEqual(hb.y + hb.height - 0.5);
      }
      expect(await overflowX(page)).toBe(0);

      // Escape closes it and gives the focus back to the button.
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(trigger).toBeFocused();
      // A click outside closes it.
      await trigger.click();
      await expect(panel).toBeVisible();
      await page.mouse.click(lang === "en" ? 300 : 60, 30); // the empty part of the bar between the country and the menu
      await expect(panel).toBeHidden();
      // The theme switch works from the menu; the language link goes to the same page in the other language.
      const before = await page.locator("html").getAttribute("class");
      await trigger.click();
      await panel.getByRole("button", { name: /dark|light|داكن|فاتح/i }).click();
      await expect.poll(() => page.locator("html").getAttribute("class")).not.toBe(before);
      await panel.locator("[data-menu-language]").click();
      const other = lang === "ar" ? "en" : "ar";
      await page.waitForURL(new RegExp(`/${other}/terms/commission`));
      await expect(page.locator("html")).toHaveAttribute("dir", other === "ar" ? "rtl" : "ltr");
      // Following a link closed the menu.
      await expect(page.locator("header").first().getByRole("button", { name: MENU })).toHaveAttribute("aria-expanded", "false");
    });

    test(`the menu, signed in: who, the back office for staff, the office link for owners, log out`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: HEIGHT });
      await quickLogin(page, "admin@aqar.test", lang);
      await page.goto(`/${lang}/terms/commission`);
      const panel = await openMenu(page);
      await expect(panel).toContainText("مدير النظام");
      await expect(panel.locator("[data-menu-backoffice]")).toBeVisible();
      await expect(panel.locator("[data-menu-add]")).toHaveCount(0); // staff do not list properties
      await expect(panel.locator("[data-menu-logout]")).toBeVisible();
      await expect(panel.locator("[data-menu-login]")).toHaveCount(0);
      await panel.locator("[data-menu-logout]").click();
      // Signed out: the bell is gone (the desktop and phone bells share the marker).
      await expect(page.locator("header [data-header-bell]")).toHaveCount(0);
      await openMenu(page);
      await expect(page.locator("header [data-menu-login]")).toBeVisible();
      await expect(page.locator("header [data-menu-logout]")).toHaveCount(0);

      await quickLogin(page, "owner1@aqar.test", lang);
      await page.goto(`/${lang}/terms/commission`);
      await openMenu(page);
      await expect(page.locator("header a[href$='/account/agent-application']:visible")).toHaveCount(1);
      await expect(page.locator("header [data-menu-add]")).toBeVisible();
      await expect(page.locator("header [data-menu-backoffice]")).toHaveCount(0);
    });
  });
}

/**
 * Staging: the strip sits above the header in the normal flow (StagingBanner.tsx). The e2e server is not a staging
 * server (that needs Cloudflare Access), so the strip is added the way staging renders it: the component's classes
 * and the body variable are read from the source, so this follows the component.
 */
test.describe("the staging strip", () => {
  const banner = /data-staging-banner className="([^"]+)"/.exec(readFileSync("app/kernel/components/layout/StagingBanner.tsx", "utf8"))![1]!;
  const bodyVar = /staging \? "(\[--aqar-banner-h:[^"\]]+\])"/.exec(readFileSync("app/root.tsx", "utf8"))![1]!;

  async function addStrip(page: Page) {
    // After hydration: React would replace a node added to the body before it.
    await waitHydrated(page);
    await page.evaluate(
      ({ cls, bodyVar: v }) => {
        const strip = document.createElement("div");
        strip.setAttribute("role", "note");
        strip.setAttribute("data-staging-banner", "");
        strip.className = cls;
        strip.innerHTML = '<p class="min-w-0 truncate">Test version — demo data<span class="font-normal max-sm:hidden"> · use demo phone numbers only: 079 000 XXXX</span></p>';
        document.body.prepend(strip);
        document.body.classList.add(v);
      },
      { cls: banner, bodyVar },
    );
  }

  for (const width of WIDTHS) {
    test(`at ${width} px the strip is above the header, never over it; full-height pages still fit the screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: HEIGHT });
      // A long page: the header sticks to the top once the strip has scrolled away.
      await page.goto("/en/terms/commission");
      await addStrip(page);
      const strip = page.locator("[data-staging-banner]");
      const header = page.locator("header").first();
      const sb = (await strip.boundingBox())!;
      const hb = (await header.boundingBox())!;
      expect(Math.round(sb.height)).toBe(24);
      expect(Math.round(sb.width)).toBe(width);
      expect(sb.y + sb.height, "the strip ends where the header starts").toBeLessThanOrEqual(hb.y + 0.5);
      expect(Math.round(hb.y)).toBe(24);
      expect(overlaps({ name: "strip", ...sb }, { name: "header", ...hb })).toBe(false);
      await page.evaluate(() => window.scrollTo(0, 600));
      expect(Math.round((await header.boundingBox())!.y), "the header sticks to the top").toBe(0);
      expect(overlaps({ name: "strip", ...(await strip.boundingBox())! }, { name: "header", ...(await header.boundingBox())! })).toBe(false);

      // A short page (the error page fills the screen): no scroll for the strip's height.
      await page.goto("/en/nothing-here");
      await addStrip(page);
      expect(await overflowY(page), "error page").toBeLessThanOrEqual(1);
      // The discovery map page scrolls (SPEC §14.12): the strip sits above the header there too.
      await page.goto("/en/jo/map");
      await waitForMap(page);
      await addStrip(page);
      expect(Math.round((await header.boundingBox())!.y), "map: header below the strip").toBe(24);
      expect(await overflowX(page)).toBe(0);
    });
  }
});
