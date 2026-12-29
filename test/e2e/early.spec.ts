import { test, expect } from "@playwright/test";

/** Play is on screen before the page's scripts have arrived. Pressing it then has to count. */
for (const path of ["/", "/release/exp-139"]) {
  test(`a press on Play before ${path} is live plays the record once it is`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
    await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: null } }));
    let open = () => {};
    const gate = new Promise<void>((r) => (open = r));
    await page.route("**/_next/static/chunks/**", async (r) => {
      await gate;
      await r.continue();
    });
    await page.goto(path, { waitUntil: "commit" });
    const play = page.getByRole("main").getByRole("button", { name: /^Play / }).first();
    await play.click();
    await page.waitForTimeout(400);
    await expect(page.getByRole("button", { name: /— open (options|the player)$/ })).toHaveCount(0);
    open();
    await expect(page.getByRole("button", { name: /— open (options|the player)$/ })).toBeVisible({ timeout: 9000 });
  });
}
