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
      // One press keeps it, and says where. Which crate is only asked if you ask.
      await expect.poll(() => inCrates(page)).toContain("Punisher");
      const kept = plate.getByRole("button", { name: /^In your crate/ });
      await expect(kept).toBeVisible();
      const picker = page.getByRole("dialog", { name: "Add Punisher to a crate" });
      await expect(picker).toBeHidden();
      await page.getByRole("status").getByRole("button", { name: "Change" }).click();
      await expect(picker).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(picker).toBeHidden();
      // Pressed again it opens the crates, and there it can come back out.
      await kept.click();
      await picker.getByRole("button", { pressed: true }).click();
      await expect.poll(() => inCrates(page)).not.toContain("Punisher");
      await page.keyboard.press("Escape");
      await expect(plate.getByRole("button", { name: "Add to a crate" })).toBeVisible();
      await plate.getByRole("button", { name: "Add to favorites" }).click();
      await expect(plate.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
    });

    test("years that were slow to come turn up by themselves", async ({ page }) => {
      let asked = 0;
      const rec = (id: string, title: string, release_date: string) => ({ id, artist: "Phoebe Bridgers", title, type: "album", artwork_url: null, release_date, genre: null, tags: [], mood: null });
      await page.route("**/api/artist?*", (r) => {
        const known = asked++ > 0;
        return r.fulfill({ json: { releases: [rec("s1", "Stranger in the Alps", known ? "2017-09-22" : "1900-01-01")], ...(known ? {} : { more: true }) } });
      });
      await page.clock.install();
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      await page.locator(".release-grid [data-release-id] button, .release-grid [data-release-id] a").first().click();
      await page.getByTitle(/^See .+ discography$/).click();
      const records = page.getByRole("region", { name: /^Discography/ });
      await expect(records).toContainText("Stranger in the Alps");
      await expect(records).not.toContainText("1900");
      await page.clock.runFor(9_000);
      await expect(records).toContainText("2017");
      expect(asked).toBe(2);
    });

    for (const [row, inSheet] of [
      ["Full album", /add to a crate/i],
      [/discography$/, /discography|back/i],
    ] as const) {
      test(`the player bar's "${row}" opens over the home page`, async ({ page }) => {
        await open(page);
        await page.getByRole("button", { name: "Play Punisher" }).click();
        await page.getByRole("button", { name: /Punisher by Phoebe Bridgers — open/ }).click();
        if (viewport.width < 768) await page.getByRole("dialog", { name: /^Now playing/ }).getByRole("button", { name: "More" }).click();
        await page.getByRole("button", { name: row }).or(page.getByRole("menuitem", { name: row })).click();
        await page.waitForURL((u) => u.pathname === "/");
        const album = page.getByRole("dialog", { name: /Punisher|Phoebe Bridgers/ });
        await expect(album).toBeVisible();
        await expect(album.getByRole("button", { name: inSheet }).first()).toBeVisible();
      });
    }
  });
}
