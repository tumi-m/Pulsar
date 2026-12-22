import { test, expect, type Page } from "@playwright/test";

/** The listening room and, on a phone, the tabs that lead to it. Flat here: no graphics chip, so the photographs. */
const boot = async (page: Page, path = "/") => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
  await page.goto(path);
};

test("four scenes, by key and by press, and a record to put on", async ({ page }) => {
  await boot(page, "/listen");
  await expect(page.getByRole("heading", { name: "Inside the player" })).toBeVisible();
  await page.getByRole("button", { name: "Sand" }).click();
  await expect(page.getByRole("heading", { name: "Sand on a singing plate" })).toBeVisible();
  // Faster than anyone means to: the last one asked for wins.
  for (const k of "1234123412") await page.keyboard.press(k);
  await expect(page.getByRole("button", { name: "Groove" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Down in the groove" })).toBeVisible();
  await page.getByRole("button", { name: "Put a record on" }).click();
  await expect(page.getByRole("region", { name: "Player" })).toBeVisible();
  // One key to stop it: the bar's.
  await expect(page.getByRole("button", { name: "Put a record on" })).toHaveCount(0);
  // It remembers where you were.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Down in the groove" })).toBeVisible();
});

test("the scene can be asked for in the address", async ({ page }) => {
  await boot(page, "/listen?scene=fourth");
  await expect(page.getByRole("heading", { name: "A record in four dimensions" })).toBeVisible();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("the tabs go where they say, and Search comes up with its field ready", async ({ page }) => {
    await boot(page);
    const tabs = page.getByRole("navigation", { name: "Tabs" });
    await expect(tabs.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByPlaceholder("Search artists, albums…")).toBeHidden();
    await tabs.getByRole("button", { name: "Search" }).tap();
    const field = page.getByPlaceholder("Search artists, albums…");
    await expect(field).toBeVisible();
    await expect(field).toBeFocused();
    await page.getByRole("button", { name: "Close search" }).tap();
    await expect(field).toBeHidden();
    await tabs.getByRole("link", { name: "Listen" }).tap();
    await expect(page).toHaveURL(/\/listen/);
    // From another page the crate opens at home, and the tabs step out from under it.
    await tabs.getByRole("button", { name: /^Your crate/ }).tap();
    await expect(page.getByRole("dialog", { name: "Your crate" })).toBeVisible();
    await expect(tabs).toHaveCSS("opacity", "0");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
