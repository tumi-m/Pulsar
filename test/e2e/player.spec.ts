import { test, expect, type Page } from "@playwright/test";

/** What is playing, full screen, on a phone. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const full = (page: Page) => page.getByRole("dialog", { name: /^Now playing/ });
const start = async (page: Page) => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
  await page.goto("/mixtapes/roller-rink");
  await page.getByRole("button", { name: "Play Roller rink" }).tap();
  await page.getByRole("button", { name: /— open the player$/ }).tap();
  await expect(full(page)).toHaveAccessibleName("Now playing: Got to Be Real by Cheryl Lynn");
};

/** A finger from one place to another, over a number of moves. */
const drag = async (page: Page, by: { x?: number; y?: number }) => {
  const cdp = await page.context().newCDPSession(page);
  const b = (await page.locator(".np-full-stage").boundingBox())!;
  const at = (k: number) => [{ x: b.x + b.width * 0.6 + (by.x ?? 0) * k, y: b.y + 60 + (by.y ?? 0) * k }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= 10; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / 10) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

test("a swipe across changes the record, and a pull down puts it away", async ({ page }) => {
  await start(page);
  await drag(page, { x: -190 });
  await expect(full(page)).toHaveAccessibleName("Now playing: A Night to Remember by Shalamar");
  await drag(page, { x: 190 });
  await expect(full(page)).toHaveAccessibleName("Now playing: Got to Be Real by Cheryl Lynn");
  await page.waitForTimeout(500);
  // Not far enough is not a pull.
  await drag(page, { y: 60 });
  await page.waitForTimeout(500);
  await expect(full(page)).toBeVisible();
  await drag(page, { y: 420 });
  await expect(full(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Got to Be Real by Cheryl Lynn — open the player" })).toBeVisible();
});

test("Back shuts what is over it, then it, and leaves you on the page", async ({ page }) => {
  await start(page);
  await full(page).getByRole("button", { name: "Up next" }).tap();
  const queue = page.getByRole("group", { name: "Up next" });
  await expect(queue).toBeVisible();
  await page.goBack();
  await expect(queue).toHaveCount(0);
  await expect(full(page)).toBeVisible();
  await page.goBack();
  await expect(full(page)).toHaveCount(0);
  await expect(page).toHaveURL(/roller-rink$/);
});

test("one press keeps it, and the way to change that opens over the player", async ({ page }) => {
  await start(page);
  await full(page).getByRole("button", { name: "Add to your crate" }).tap();
  await expect(full(page).getByRole("button", { name: /^In your crate/ })).toBeVisible();
  // It lands on that key: the tab bar has no business coming up over the others.
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-catching"))).toBe(false);
  await page.getByRole("status").getByRole("button", { name: "Change" }).tap();
  const picker = page.getByRole("dialog", { name: /^Add Got to Be Real/ });
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(full(page)).toBeVisible();
});

test("a record nobody has a preview of says so, and says where it is", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: null } }));
  await page.goto("/release/exp-139");
  await page.getByRole("main").getByRole("button", { name: /^Play / }).first().tap();
  await page.getByRole("button", { name: /— open the player$/ }).tap();
  await expect(full(page).getByText("No preview", { exact: true })).toBeVisible();
  await expect(full(page).getByRole("link", { name: /^Hear it on/ }).first()).toBeVisible();
});

for (const [name, width, height] of [["small", 320, 568], ["turned on its side", 740, 360], ["short", 390, 664]] as const) {
  test(`every key is on the screen: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page);
    await page.waitForTimeout(700);
    for (const key of ["Put the player back", "More", "Previous track", "Next track", "Pause", "Shuffle", "Repeat this one", "Visualise", "Up next"]) {
      await expect(full(page).getByRole("button", { name: key, exact: true })).toBeInViewport({ ratio: 1 });
    }
  });
}

test("Up next hears Escape from the moment it is there", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/mixtapes/roller-rink");
  await page.getByRole("button", { name: "Play Roller rink" }).click();
  const bar = page.getByRole("region", { name: "Player" });
  await expect(bar).toBeVisible({ timeout: 9000 });
  // Pressed as soon as anything can run after it has appeared, which is quicker than a hand and no quicker than a slow phone.
  await page.evaluate(() => {
    new MutationObserver((_, seen) => {
      if (!document.querySelector('[role=group][aria-label="Up next"]')) return;
      seen.disconnect();
      const soon = new MessageChannel();
      soon.port1.onmessage = () => {
        document.documentElement.dataset.pressed = "";
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      };
      soon.port2.postMessage(0);
    }).observe(document.body, { childList: true, subtree: true });
  });
  await bar.getByRole("button", { name: "Up next", exact: true }).click();
  await expect(page.locator("html[data-pressed]")).toBeAttached();
  await expect(page.getByRole("group", { name: "Up next" })).toBeHidden();
});
