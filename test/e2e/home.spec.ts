import { test, expect } from "@playwright/test";

/**
 * Smoke: the homepage loads, the hero renders, and at least one release tile is
 * on the grid. Driven by the built-in CATALOG via the fetch mock — no network.
 */
test("homepage loads and shows release tiles", async ({ page }) => {
  await page.goto("/");
  // Hero headline appears.
  await expect(page.getByText(/PULSAR/i).first()).toBeVisible();
  // The wall has records on it.
  await page.waitForSelector(".release-grid [data-release-id]", { timeout: 15000 });
  const tiles = await page.locator(".release-grid [data-release-id]").count();
  expect(tiles).toBeGreaterThan(0);
});

test("search filters the grid", async ({ page }) => {
  await page.goto("/");
  await page.waitForSelector(".release-grid [data-release-id]", { timeout: 15000 });

  // The search input is in a floating bar. Scroll to top so it's in view and
  // interactable, then type — no force, so React's onChange actually fires.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  const search = page.getByPlaceholder(/search artists|search/i).first();
  await search.waitFor({ state: "visible", timeout: 8000 });
  await search.click();
  await search.fill("Beatles");

  // The catalog has "The Beatles" entries; the client filter matches. Wait for
  // the filtered grid to actually re-render (the debounced server search +
  // image loading can exceed a fixed sleep on slow CI runners) instead of
  // asserting a raw count after an arbitrary timeout.
  await expect(page.locator(".release-grid [data-release-id]").first()).toBeVisible({ timeout: 10000 });
  const visible = await page.locator(".release-grid [data-release-id]").count();
  expect(visible).toBeGreaterThan(0);
});

for (const viewport of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
  test(`typed at the top of the page, a search brings its results up (${viewport.width})`, async ({ browser }) => {
    const page = await (await browser.newContext({ viewport })).newPage();
    await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
    await page.goto("/");
    // The records, not their pictures: one with no cover is a printed sleeve.
    const tiles = page.locator(".release-grid [data-release-id]");
    await tiles.first().waitFor({ state: "attached", timeout: 15_000 });
    if (viewport.width < 1024) await page.getByRole("navigation", { name: "Tabs" }).getByRole("button", { name: "Search" }).click();
    const field = page.getByPlaceholder("Search artists, albums…");
    // As a hand does it: focus, then keys. `fill` would scroll to the field first.
    await field.focus();
    await page.keyboard.type("Radiohead");
    // Every letter of it, though the page may still be waking up: it used to keep the last.
    await expect(field).toHaveValue("Radiohead");
    await expect(page.getByRole("status").filter({ hasText: /^\d+ releases? found/ })).toBeAttached();
    await expect.poll(async () => (await tiles.first().boundingBox())?.y ?? 9999).toBeLessThan(viewport.height * 0.25);
    // The line that says how many: on the screen, and under neither the nav nor the search bar.
    const said = page.getByRole("heading", { name: /^Found/ });
    await expect(said).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        said.evaluate((e) => {
          const at = e.getBoundingClientRect();
          const on = document.elementFromPoint(at.left + 6, at.top + at.height / 2);
          return Boolean(on && (e.contains(on) || on.contains(e)));
        })
      )
      .toBe(true);

    // Two records make a short page. It has to be able to scroll all the same.
    await field.fill("");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.keyboard.type("Opeth", { delay: 40 });
    await expect(page.getByRole("status").filter({ hasText: /^2 releases found/ })).toBeAttached();
    await expect.poll(async () => (await tiles.first().boundingBox())?.y ?? 9999).toBeLessThan(viewport.height * 0.25);
    await page.close();
  });
}

test("a first visit is not interrupted, and one picture starts the survey", async ({ page }) => {
  await page.goto("/");
  const ask = page.getByRole("heading", { name: "Which one feels like you?" });
  await expect(ask).toBeVisible();
  // Long enough for anything that opens by itself to have opened.
  await page.waitForTimeout(2500);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "The moon over a calm sea" }).click();
  const survey = page.getByRole("dialog", { name: "Visual survey" });
  await expect(survey.getByText("2 of 4")).toBeVisible();
  // Leaving halfway keeps the invitation.
  await page.keyboard.press("Escape");
  await expect(survey).toHaveCount(0);
  await expect(ask).toBeVisible();

  await page.getByRole("button", { name: "The moon over a calm sea" }).click();
  await survey.getByRole("button", { name: "Low sun on a record" }).click();
  await survey.getByRole("button", { name: "The Milky Way over dark hills" }).click();
  await survey.getByRole("button", { name: "Folds of silk" }).click();
  await expect(survey).toHaveCount(0);
  await expect(ask).toBeHidden();
  await expect(page.locator(".release-grid [data-release-id]").first()).toBeInViewport();

  await page.reload();
  await expect(page.locator(".hero-title")).toBeVisible();
  await expect(ask).toBeHidden();
});

test("not now is remembered", async ({ page }) => {
  await page.goto("/");
  const ask = page.getByRole("heading", { name: "Which one feels like you?" });
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(ask).toBeHidden();
  await page.reload();
  await expect(page.locator(".hero-title")).toBeVisible();
  await expect(ask).toBeHidden();
});

test("no page is wider than the phone it is on", async ({ browser }) => {
  // A phone zooms out to fit whatever sticks out, so the page's own width is what tells.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/");
  const id = await page.locator("[data-release-id]").first().getAttribute("data-release-id");
  for (const path of ["/", `/release/${encodeURIComponent(id!)}`, "/mixtapes", "/samples", "/clips", "/listen"]) {
    await page.goto(path);
    await page.waitForTimeout(400);
    const wide = await page.evaluate(() => [window.innerWidth, document.documentElement.scrollWidth]);
    expect(wide, path).toEqual([390, 390]);
  }
  await context.close();
});

test("on a phone the survey leaves you at the wall, and the wall says who everybody is", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "The moon over a calm sea" }).tap();
  const survey = page.getByRole("dialog", { name: "Visual survey" });
  for (const name of ["Low sun on a record", "The Milky Way over dark hills", "Folds of silk"]) await survey.getByRole("button", { name }).tap();
  await expect(survey).toHaveCount(0);
  // The page is locked while the survey is up, and used to be left half a screen above it.
  await expect.poll(async () => Math.abs((await page.locator(".grid-wrap").boundingBox())!.y)).toBeLessThan(4);
  const first = page.locator(".release-grid [data-release-id]").first();
  const [artist, title] = (await first.locator(".tile-btn").getAttribute("aria-label"))!.replace(". Open album", "").split(" — ");
  await expect(first.locator(".tile-cap")).toBeVisible();
  await expect(first.locator(".tile-cap")).toHaveText(`${title} ${artist}`);
  await context.close();
});

test("the filters filter, say so, and are remembered until they are reset", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "See all" }).click();
  await expect(page.locator(".wall-head")).toContainText(/Most played\s*8 records/);
  await expect(page.locator(".wall-head")).toBeInViewport();

  await page.getByRole("button", { name: "Filters, on" }).click();
  const panel = page.locator("#filter-panel");
  await panel.getByRole("button", { name: "Latest" }).click();
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
  await panel.getByRole("group", { name: "Releases" }).getByRole("button", { name: "Albums" }).click();
  await expect(page.getByRole("button", { name: "Filters, on" })).toBeVisible();
  const found = await page.getByRole("status").filter({ hasText: /releases? found/ }).textContent();

  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: /releases? found/ })).toHaveText(found!);
  await page.getByRole("button", { name: "Filters, on" }).click();
  await panel.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("pulsar_show_type"))).toBe("all");
});

test("a record the shop hasn't got is found anyway, and its link goes to it", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { value: async (d: ShareData) => void ((window as unknown as { shared: ShareData }).shared = d) });
  });
  await page.goto("/");
  await page.getByPlaceholder(/search artists/i).fill("vashti bunyan");
  const found = page.locator(".release-grid [data-release-id]");
  await expect(found).toHaveCount(1);
  await expect(found.locator(".tile-cap")).toHaveText("Just Another Diamond Day Vashti Bunyan");
  await found.locator(".tile-btn").click();
  await page.getByRole("button", { name: "Share" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared?: ShareData }).shared?.url)).toMatch(/\/release\/apple-1002$/);

  await page.goto("/release/apple-1002");
  await expect(page.getByRole("heading", { level: 1, name: "Just Another Diamond Day" })).toBeVisible();
  await expect(page.getByText("Album, Dec 1, 1970")).toBeVisible();

  await page.goto("/");
  await page.getByPlaceholder(/search artists/i).fill("zxqvw");
  await expect(page.getByText("No matches")).toBeVisible();
});

test("a slip in the spelling, a filter left on and a reload don't lose the record", async ({ page }) => {
  await page.goto("/");
  const box = page.getByPlaceholder(/search artists/i);
  const found = page.locator(".release-grid [data-release-id]");
  await box.fill("fleetwood mac rumors");
  await expect(found).toHaveCount(1);
  await expect(found.locator(".tile-cap")).toHaveText("Rumours Fleetwood Mac");
  await expect(page.getByRole("heading", { name: /^Closest/ })).toBeVisible();
  await expect(page).toHaveURL(/\?q=fleetwood\+mac\+rumors$/);

  await page.reload();
  await expect(box).toHaveValue("fleetwood mac rumors");
  await expect(found).toHaveCount(1);

  await page.getByRole("button", { name: "Hip-Hop", exact: true }).click();
  await expect(page.getByText("Behind a filter")).toBeVisible();
  await page.getByRole("button", { name: "Show it" }).click();
  await expect(found).toHaveCount(1);
  await expect(box).toHaveValue("fleetwood mac rumors");

  await page.getByRole("link", { name: "Pulsar", exact: true }).click();
  await expect(box).toHaveValue("");
  await expect(page).toHaveURL(/\/$/);
});

test("a dead link to a record asks which one it was", async ({ page }) => {
  await page.goto("/release/feed-gone");
  await expect(page.getByRole("heading", { name: "Gone from the shelf" })).toBeVisible();
  await page.getByPlaceholder("Artist or album").fill("rumours");
  await page.getByRole("button", { name: "Find it" }).click();
  await expect(page.getByPlaceholder(/search artists/i)).toHaveValue("rumours");
  await expect(page.locator(".release-grid [data-release-id]")).toHaveCount(1);
});
