import { test, expect, type Page } from "@playwright/test";

/** Going through a page by the Tab key: whatever it lands on can be seen, all of it. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
});

/** Where the focus is, against what the bars leave of the window. */
const landed = (page: Page) =>
  page.evaluate(() => {
    const e = document.activeElement as HTMLElement;
    const at = e.getBoundingClientRect();
    const inPage = Boolean(e.closest("#main"));
    const bars = [document.querySelector(".tab-bar"), document.querySelector('[role="region"][aria-label="Player"], section[aria-label="Player"]')];
    const floor = Math.min(innerHeight, ...bars.map((b) => b?.getBoundingClientRect()).filter((b) => b && b.height > 0).map((b) => b!.top));
    return { name: (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 50), inPage, ok: at.left >= -1 && at.right <= innerWidth + 1 && at.bottom <= floor + 1 && (at.top >= 0 || at.height > floor) };
  });

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`nothing the keyboard lands on is under a bar or off the side (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const shelf = page.locator(".played-shelf button");
    await shelf.first().click();
    await expect(page.getByRole("region", { name: "Player" })).toBeVisible();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await shelf.first().focus();
    let seen = 0;
    for (let i = 0; i < 34; i++) {
      await page.keyboard.press("Tab");
      await expect.poll(async () => (await landed(page)).ok, { message: JSON.stringify(await landed(page)) }).toBe(true);
      if ((await landed(page)).inPage) seen++;
    }
    expect(seen).toBeGreaterThan(25);
  });
}

test("going back up to the nav by keyboard doesn't move the page", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => window.scrollTo({ top: 1200, behavior: "instant" }));
  await page.getByRole("button", { name: "Open menu" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => scrollY)).toBe(1200);
});
