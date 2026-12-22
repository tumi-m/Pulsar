import { test, expect, type Page } from "@playwright/test";

/** A record's own page, and the player bar away from the home page. */
const SIZES = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: null } }));
  await page.goto("/release/exp-139");
  await expect(page.getByRole("heading", { level: 1, name: "Punisher" })).toBeVisible();
}
const inCrates = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("pulsar_crates_v2") ?? "[]").flatMap((c: { releases: { title: string }[] }) => c.releases.map((r) => r.title)));

for (const { name, viewport } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("the record can be crated and loved on its own page", async ({ page }) => {
      await open(page);
      const plate = page.getByRole("region", { name: "Punisher by Phoebe Bridgers" });
      await plate.getByRole("button", { name: "Add to a crate" }).click();
      const picker = page.getByRole("dialog", { name: "Add Punisher to a crate" });
      await picker.getByRole("button").nth(1).click();
      await expect.poll(() => inCrates(page)).toContain("Punisher");
      await page.keyboard.press("Escape");
      await expect(picker).toBeHidden();
      await expect(plate.getByRole("button", { name: /^In your crate/ })).toBeVisible();
      await plate.getByRole("button", { name: "Add to favorites" }).click();
      await expect(plate.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
    });

    for (const [row, inSheet] of [
      ["Full album", /add to a crate/i],
      [/discography$/, /discography|back/i],
    ] as const) {
      test(`the player bar's "${row}" opens over the home page`, async ({ page }) => {
        await open(page);
        await page.getByRole("button", { name: "Play Punisher" }).click();
        await page.getByRole("button", { name: /Punisher by Phoebe Bridgers — open options/ }).click();
        await page.getByRole("button", { name: row }).or(page.getByRole("menuitem", { name: row })).click();
        await page.waitForURL((u) => u.pathname === "/");
        const album = page.getByRole("dialog", { name: /Punisher|Phoebe Bridgers/ });
        await expect(album).toBeVisible();
        await expect(album.getByRole("button", { name: inSheet }).first()).toBeVisible();
      });
    }
  });
}
