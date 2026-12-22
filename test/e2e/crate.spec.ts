import { test, expect } from "@playwright/test";

/** The crate panel, on a phone (the key in the search dock) and a desktop (the key in the navbar). */
const SIZES = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

const crateKey = /^(your|open) crate/i;

for (const { name, viewport } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("an empty crate opens and offers records to start with", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
      await page.goto("/");
      await page.getByRole("button", { name: crateKey }).filter({ visible: true }).first().click();
      const panel = page.getByRole("dialog", { name: "Your crate" });
      await expect(panel).toBeVisible();
      const add = panel.getByRole("button", { name: /^Add .+ to the crate$/ }).first();
      await add.click();
      await expect(panel.getByRole("button", { name: "Export 1 to a playlist" })).toBeVisible();
    });

    test("a record saved without artwork is listed, not a crash", async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem("pulsar_quiz_skipped", "1");
        localStorage.setItem(
          "pulsar_crates_v2",
          JSON.stringify([
            { id: "default", name: "Old crate", releases: [{ id: "old-1", artist: "Enya", title: "Boadicea", type: "single" }] },
          ])
        );
      });
      await page.goto("/");
      await page.getByRole("button", { name: crateKey }).filter({ visible: true }).first().click();
      const panel = page.getByRole("dialog", { name: "Your crate" });
      // By its row: the sleeve printed for it says its name too, and some say it five times.
      await expect(panel.getByRole("button", { name: "Boadicea Enya" })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Export 1 to a playlist" })).toBeVisible();
    });
  });
}
