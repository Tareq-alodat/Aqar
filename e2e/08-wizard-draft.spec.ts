import { expect, test } from "@playwright/test";
import { quickLogin } from "./helpers";

/**
 * The wizard's draft behaviour (SPEC §7) on the UI-1d-ii controls: the type cards create the draft, a step tile
 * navigates, an invalid price shows its field error and stops Next, valid values autosave and survive a reload, and the draft can
 * be deleted. (The full submit journey with a photo is in 03.)
 */
test("wizard draft: type cards, field error, autosave and resume, delete", async ({ page }) => {
  await quickLogin(page, "owner1@aqar.test");
  await page.goto("/en/listings/new");

  await page.locator("label", { hasText: /^Residential$/ }).click();
  await page.locator("label", { hasText: /^Apartment$/ }).click();
  await page.locator("label", { hasText: /^For sale$/ }).click();
  // The chosen cards show a check (selection is not colour alone).
  await expect(page.locator("label", { hasText: /^Apartment$/ }).locator("[data-check]")).toHaveCount(1);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/listings\/\d+\/edit/);
  const draftUrl = page.url().split("?")[0]!;

  // Go to "Ownership & price" through the step tile; an invalid price shows its error and a valid one saves.
  await page.getByRole("navigation", { name: /steps/i }).getByRole("button", { name: /Ownership/ }).click();
  await page.waitForURL(/step=ownership/);
  const price = page.getByRole("textbox", { name: "Price", exact: true });
  await price.fill("-5");
  await expect(page.getByText("Check this value.")).toBeVisible();
  // A typed value that is not a valid number stops "Next" (the step check).
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Fix the marked fields on this step before moving on.")).toBeVisible();
  // The autosave is debounced; wait for the request that stores the valid price.
  const saved = page.waitForResponse((r) => r.url().includes("/api/v1/my/listings") && r.request().method() !== "GET" && r.ok() && (r.request().postData() ?? "").includes("123000"));
  await price.fill("123000");
  await saved;
  await expect(page.getByText("Check this value.")).toHaveCount(0);

  // Resume: reload the page, the value is still there.
  await page.goto(`${draftUrl}?step=ownership`);
  await expect(page.getByRole("textbox", { name: "Price", exact: true })).toHaveValue(/123,?000/);

  // Back and Next move between steps.
  await page.getByRole("button", { name: "Back" }).click();
  await page.waitForURL(/step=details/);
  await page.getByRole("button", { name: "Next" }).click();
  await page.waitForURL(/step=ownership/);

  // Delete the draft (the confirm dialog is accepted).
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete draft" }).click();
  await page.waitForURL(/\/listings\/new$/);
});
