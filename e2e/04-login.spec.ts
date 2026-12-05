import { expect, test } from "@playwright/test";
import { quickLogin } from "./helpers";

/** Journey 5 — login with the password form, logout, and the dev quick login (SPEC §13, §20.2). */

const DEV_PASSWORD = "aqar-dev-password";

test("password login, logout, quick login", async ({ page }) => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill("owner1@aqar.test");
  await page.getByLabel("Password").fill(DEV_PASSWORD);
  await page.getByRole("button", { name: /log in/i }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/login"));
  await expect(page.locator("header")).toContainText("أحمد العمري");

  // Logout (POST /logout from the header).
  await page.locator("header").getByRole("button", { name: "Log out" }).click();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("header")).not.toContainText("أحمد العمري");

  // The dev quick login (localhost only): one click as the super_admin.
  await quickLogin(page, "admin@aqar.test");
  await expect(page.locator("header")).toContainText("مدير النظام");
});
