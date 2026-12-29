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

/** YouTube's player, as far as Pulsar uses it: a frame that says it is playing. */
const withYouTube = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem("pulsar_listen_with", "youtube_music");
    (window as unknown as { YT: unknown }).YT = {
      Player: class {
        at = 0;
        constructor(el: HTMLElement, private o: { events: { onReady(): void; onStateChange(e: { data: number }): void } }) {
          const f = document.createElement("iframe");
          f.srcdoc = "<body style='margin:0;height:100vh;background:linear-gradient(120deg,#7a1f3d,#d98a3d)'>";
          el.replaceWith(f);
          setTimeout(() => o.events.onReady(), 30);
        }
        loadVideoById() { setTimeout(() => this.o.events.onStateChange({ data: 1 }), 30); }
        playVideo() { this.o.events.onStateChange({ data: 1 }); }
        pauseVideo() { this.o.events.onStateChange({ data: 2 }); }
        stopVideo() {}
        seekTo(s: number) { this.at = s; }
        getCurrentTime() { return this.at; }
        getDuration() { return 230; }
      },
    };
  });

/** Whether the video is what is on top at nine places in it, and as big as it has to be. */
const seen = async (page: Page) => {
  const b = (await page.getByRole("region", { name: "YouTube video" }).boundingBox())!;
  expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(200);
  return page.evaluate(({ x, y, width: w, height: h }) => [0.04, 0.5, 0.96].flatMap((i) => [0.04, 0.5, 0.96].map((j) => Boolean(document.elementFromPoint(x + w * i, y + h * j)?.closest(".video-well")))).every(Boolean), b);
};

for (const [name, width, height] of [["phone", 390, 844], ["small", 320, 568], ["turned on its side", 740, 360]] as const) {
  test(`YouTube's video has the sleeve's place, and nothing on top of it: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await withYouTube(page);
    await page.route("**/api/ytvideo?*", (r) => r.fulfill({ json: { videoId: "aaaaaaaaaaa", reason: "ok" } }));
    await start(page);
    const video = page.getByRole("region", { name: "YouTube video" });
    await expect(video).toHaveClass(/is-docked/);
    await page.waitForTimeout(700);
    expect(await seen(page)).toBe(true);
    for (const key of ["Put the player back", "More", "Previous track", "Next track", "Pause", "Shuffle", "Repeat this one", "Visualise", "Up next"]) {
      await expect(full(page).getByRole("button", { name: key, exact: true })).toBeInViewport({ ratio: 1 });
    }
    for (const over of ["Up next", "More"]) {
      await full(page).getByRole("button", { name: over, exact: true }).tap();
      await page.waitForTimeout(600);
      expect(await seen(page)).toBe(true);
      expect((await full(page).getByRole("group", { name: over === "More" ? "Track options" : over }).boundingBox())!.height).toBeGreaterThan(200);
      await page.goBack();
      await page.waitForTimeout(300);
    }
    await full(page).getByRole("button", { name: "Add to your crate" }).tap();
    await page.waitForTimeout(500);
    expect(await seen(page)).toBe(true);
    // A sheet is another matter: it is asked for, and goes over all of it.
    await full(page).getByRole("button", { name: "YouTube Music" }).tap();
    await expect(page.getByRole("dialog", { name: "Listen with" })).toBeVisible();
    await page.waitForTimeout(700);
    expect(await seen(page)).toBe(false);
    await page.goBack();
    await page.waitForTimeout(500);
    // Away, it goes back to its corner over the bar.
    await full(page).getByRole("button", { name: "Put the player back" }).tap();
    await expect(full(page)).toHaveCount(0);
    await expect(video).not.toHaveClass(/is-docked/);
    await page.waitForTimeout(300);
    expect(await seen(page)).toBe(true);
  });
}

for (const [name, width, height] of [["desktop", 1280, 800], ["tablet", 820, 1000]] as const) {
  test(`what is up next and what was kept stand clear of the video: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await withYouTube(page);
    await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
    await page.route("**/api/ytvideo?*", (r) => r.fulfill({ json: { videoId: "aaaaaaaaaaa", reason: "ok" } }));
    await page.goto("/mixtapes/roller-rink");
    await page.getByRole("button", { name: "Play Roller rink" }).click();
    const video = page.getByRole("region", { name: "YouTube video" });
    await expect(video).toBeVisible();
    await page.getByRole("button", { name: "Up next", exact: true }).click();
    const queue = page.getByRole("group", { name: "Up next" });
    await expect(queue).toBeVisible();
    await page.waitForTimeout(500);
    const [q, v] = [(await queue.boundingBox())!, (await video.boundingBox())!];
    expect(q.y).toBeGreaterThan(0);
    expect(q.y + q.height).toBeLessThanOrEqual(v.y);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add Got to Be Real to a crate" }).click();
    const said = (await page.getByText(/^Added to/).boundingBox())!;
    expect(said.x + said.width).toBeLessThan(v.x);
    expect(await seen(page)).toBe(true);
  });
}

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
