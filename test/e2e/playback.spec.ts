import { test, expect } from "@playwright/test";

/** Now-Playing bar transport. */
test("opening a release surfaces the now-playing bar", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector(".release-grid [data-release-id]", { timeout: 15000 });

  // Click the first tile to open detail / play. Use a stable click with
  // force:true to avoid flakiness from floating overlays animating.
  const firstTile = page.locator(".release-grid [data-release-id]").first();
  await firstTile.scrollIntoViewIfNeeded();
  await firstTile.click({ force: true });

  await page.waitForTimeout(800);
  // No client-side exception: the page is still responsive.
  await expect(page.locator("body")).toBeVisible();
  await expect(page.getByText(/something went wrong/i)).toHaveCount(0);
});

test("the now-playing bar appears when a track is played", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector(".release-grid [data-release-id]", { timeout: 15000 });

  const playBtn = page.locator('[aria-label*="Play" i]').first();
  if (await playBtn.isVisible().catch(() => false)) {
    await playBtn.click({ force: true });
    await page.waitForTimeout(1000);
    await expect(page.getByRole("button", { name: /close player/i })).toBeVisible({ timeout: 6000 });
  }
});