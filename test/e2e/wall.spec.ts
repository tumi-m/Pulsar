import { test, expect } from "@playwright/test";

/** The wall of covers on a desk, and the bars that float over it. */
test.use({ viewport: { width: 1360, height: 850 } });

test("a record opens over the wall, and the wall doesn't move", async ({ page }) => {
  await page.goto("/");
  const tiles = page.locator(".release-grid .tile");
  await tiles.first().waitFor();
  // Everybody says who they are, without being pointed at.
  await tiles.nth(2).scrollIntoViewIfNeeded();
  await expect(tiles.nth(2).locator(".tile-cap")).toHaveCSS("opacity", "1");
  const boxes = () => tiles.evaluateAll((all) => all.slice(0, 8).map((t) => t.getBoundingClientRect()).map((r) => [r.x, r.y, r.width].map(Math.round).join()));
  await tiles.nth(1).locator(".tile-btn").hover();
  await page.waitForTimeout(300);
  const before = await boxes();
  await tiles.nth(1).locator(".tile-btn").click();
  const panel = page.getByRole("dialog");
  await expect(panel).toBeVisible();
  expect(await boxes()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  expect(await boxes()).toEqual(before);
});

test("what scrolls under the nav doesn't show through it", async ({ page }) => {
  for (const [path, word] of [["/", ".hero-home h2"], ["/mixtapes/roller-rink", ".hero-title"]] as const) {
    await page.goto(path);
    const html = page.locator("html");
    await expect(html).not.toHaveAttribute("data-under", "");
    await page.evaluate((sel) => window.scrollTo(0, document.querySelector(sel)!.getBoundingClientRect().top - 20), word);
    await expect(html).toHaveAttribute("data-under", "");
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector(".site-nav")!, "::before").opacity)).toBe("1");
  }
});

test("the nav says where you are, and Samples is a page", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: /^Samples/ }).click();
  await expect(page).toHaveURL(/\/samples$/);
  await expect(nav.getByRole("link", { name: /^Samples/ })).toHaveAttribute("aria-current", "page");
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
});
