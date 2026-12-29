import { test, expect, type Page } from "@playwright/test";

/** Clips: one record at a time, on a phone and on a desk. */
const SIZES = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

const open = async (page: Page) => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3", track: "The One That Is On", song: "The One That Is On", hear: "A bell, late." } }));
  await page.route("**/api/dig", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { on: false } }) : r.fulfill({ body: '{"t":"end","how":"off"}\n' })));
  await page.goto("/clips");
  await expect(page.locator(".clip").first()).toBeVisible();
};
const now = (page: Page) => page.locator(".clip:not([inert])");

for (const { name, viewport } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("one clip fills the screen, and the next one comes after it", async ({ page }) => {
      await open(page);
      await expect(now(page)).toHaveCount(1);
      const first = await now(page).getAttribute("aria-label");
      const box = (await now(page).boundingBox())!;
      expect(Math.round(box.height)).toBe(viewport.height);
      await page.keyboard.press("ArrowDown");
      await expect(now(page)).not.toHaveAttribute("aria-label", first!);
      await page.keyboard.press("ArrowUp");
      await expect(now(page)).toHaveAttribute("aria-label", first!);
      // Quick presses count from where it is going: two on and two back is home.
      for (const k of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"]) await page.keyboard.press(k);
      await page.waitForTimeout(900);
      await expect(now(page)).toHaveAttribute("aria-label", first!);
      // Nothing hangs off the side of a phone.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    });

    test("a clip says which song of the record is playing", async ({ page }) => {
      await open(page);
      const name = now(page).locator(".clip-name p");
      // A record by itself: not one half of a pair, and not a guess.
      for (let i = 0; i < 8 && !(await name.count()); i++) {
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(700);
      }
      // Being looked at by Playwright counts as a visitor's touch, so it may have
      // started already, and a press while it is looked up calls it off.
      await expect(async () => {
        if (!(await name.innerText()).includes("playing")) await now(page).click({ position: { x: 120, y: 260 } });
        await expect(name).toContainText("playing", { timeout: 1_500 });
      }).toPass({ timeout: 12_000 });
      await expect(name).toContainText(", playing The One That Is On");
    });

    test("loving and keeping a record stick", async ({ page }) => {
      await open(page);
      const clip = now(page);
      const love = clip.getByRole("button", { name: "Favorite", exact: true });
      await love.click();
      await expect(love).toHaveAttribute("aria-pressed", "true");
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pulsar_favorites_v1") ?? localStorage.getItem("pulsar_favorites") ?? "[]").length)).toBe(1);
      const crate = clip.getByRole("button", { name: "In my crate" });
      await crate.click();
      await expect(crate).toHaveAttribute("aria-pressed", "true");
    });

    test("the chat answers from the sleeve notes when there is nobody to ask", async ({ page }) => {
      await open(page);
      await now(page).getByRole("button", { name: "Ask about this record" }).click();
      const log = page.getByRole("log", { name: "Conversation" });
      await expect(log).toBeVisible();
      await page.getByRole("button", { name: "More like this" }).click();
      await expect(log.getByText(/^(Try|Out of the same crates)/)).toBeVisible();
      await page.getByPlaceholder("Ask anything about it").fill("What year is it from?");
      await page.keyboard.press("Enter");
      await expect(log.getByText("What year is it from?")).toBeVisible();
      await expect(log.getByRole("article").last()).toContainText(/came out in \d{4}/);
      await page.keyboard.press("Escape");
      await expect(log).toBeHidden();
    });

    test("naming a record by ear says whether you were right, and which it was", async ({ page }) => {
      await open(page);
      // Exactly: "That's the Way of the World by Earth, Wind & Fire" has it too.
      await page.getByRole("button", { name: "By ear", exact: true }).click();
      const options = now(page).getByRole("group", { name: "Your answer" }).getByRole("button");
      await expect(options).toHaveCount(4);
      await options.nth(1).click();
      await expect(now(page).getByRole("status")).toContainText(/\w/);
      await expect(options).toHaveCount(0);
    });
  });
}

test("on a phone turned on its side, the words are beside the sleeve, not on it", async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.goto("/clips");
  const at = (part: string) => page.locator(".clip:not([inert])").first().locator(part).boundingBox({ timeout: 1500 });
  // The play key comes and goes while the clip gets ready.
  await expect(async () => {
    const [play, name, rail] = [(await at(".clip-play"))!, (await at(".clip-name"))!, (await at(".clip-rail"))!];
    expect(play.x + play.width).toBeLessThan(name.x);
    expect(name.y).toBeGreaterThan(48);
    expect(rail.y + rail.height).toBeLessThanOrEqual(360);
  }).toPass({ timeout: 15_000 });
});
