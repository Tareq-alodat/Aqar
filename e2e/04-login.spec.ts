import { expect, test } from "@playwright/test";
import { decrypt } from "../server/kernel";
import { e2eDb, quickLogin } from "./helpers";

/**
 * Journey 5 — login with the password form, logout, and the dev quick login (SPEC §13, §20.2); registering with a
 * phone from another country through the searchable "Phone country" selector (SPEC §8).
 */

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

test("register with a Kuwaiti mobile through the Phone country selector", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => void (m.type() === "error" && errors.push(m.text())));
  await page.goto("/ar/register");
  // The selector is labelled "Phone country", never "country", and defaults to the market (Jordan).
  await expect(page.getByRole("button", { name: "رمز دولة الهاتف: +962 (JO)" })).toBeVisible();

  await page.goto("/en/register");
  const email = `kw.${Date.now()}@aqar.test`;
  await page.getByLabel("Full name").fill("Kuwaiti Buyer");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a-long-password");
  await page.getByRole("button", { name: "Phone country: +962 (JO)" }).click();
  const search = page.getByRole("combobox", { name: "Search for a country or code" });
  await search.fill("kuwait");
  await expect(page.getByRole("option")).toHaveCount(1);
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Phone country: +965 (KW)" })).toBeFocused();
  await page.getByLabel("Phone number").fill("9876 5432");
  await page.getByRole("button", { name: /create account/i }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/register"));
  await expect(page.locator("header")).toContainText("Kuwaiti Buyer");

  const row = (await e2eDb()("users").where({ email }).first("phone_encrypted")) as { phone_encrypted: string };
  expect(decrypt(row.phone_encrypted, Buffer.from(process.env.ENCRYPTION_KEY!, "base64"))).toBe("+96598765432");
  expect(errors).toEqual([]);
});
