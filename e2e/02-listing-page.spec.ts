import { expect, test } from "@playwright/test";
import { decrypt } from "../server/kernel";
import { e2eDb, expectPinsMatchList, waitForMap } from "./helpers";

/**
 * Journey 2 — listing page (SPEC §10, CLAUDE.md rules 1–2): from a result card to the listing page; title,
 * price, gallery, the approximate-area map and the supervisor's number are shown; the exact point and the
 * lister's phone are nowhere in the HTML.
 */

test("listing page from a card: content shown, no exact point or lister phone", async ({ page }) => {
  await page.goto("/en/jo/map");
  await waitForMap(page);
  // The list is re-rendered once the map's first search answers: click when it has settled.
  await expectPinsMatchList(page, "before opening a card");
  const card = page.locator("aside article a[href*='/property/']").first();
  await expect(card).toBeVisible();
  for (let attempt = 0; attempt < 2 && !/\/property\/\d+/.test(page.url()); attempt++) {
    await card.click();
    await page.waitForURL(/\/en\/property\/\d+/, { timeout: 15_000 }).catch(() => undefined);
  }
  await page.waitForURL(/\/en\/property\/\d+/);
  const id = Number(/\/property\/(\d+)/.exec(page.url())![1]);

  await expect(page.locator("main h1").first()).toBeVisible();
  await expect(page.locator("main")).toContainText("JOD");
  await expect(page.locator("main img").first()).toBeVisible();
  await expect(page.locator("section[aria-labelledby='location-title']")).toBeVisible();
  // The public contact is the assigned supervisor's work mobile (demo range in the seed).
  await expect(page.locator("section[aria-labelledby='contact-title']")).toContainText("+962 79 000");

  const row = (await e2eDb().raw("SELECT ST_X(p.point::geometry) AS lng, ST_Y(p.point::geometry) AS lat, l.owner_phone_encrypted FROM listings l JOIN properties p ON p.id = l.property_id WHERE l.id = ?", [id])).rows[0] as {
    lng: number;
    lat: number;
    owner_phone_encrypted: string;
  };
  const html = await page.content();
  expect(html).not.toContain(row.lng.toFixed(5));
  expect(html).not.toContain(row.lat.toFixed(5));
  const phone = decrypt(row.owner_phone_encrypted, Buffer.from(process.env.ENCRYPTION_KEY!, "base64"));
  expect(html).not.toContain(phone);
  expect(html).not.toContain(`0${phone.slice(4)}`);
});
