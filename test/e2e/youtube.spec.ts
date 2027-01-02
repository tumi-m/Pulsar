import { test, expect, type Page } from "@playwright/test";

/** Whole songs from YouTube, whose terms say that its picture is seen while it plays: 200px each way or more, and nothing on top. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const full = (page: Page) => page.getByRole("dialog", { name: /^Now playing/ });
const video = (page: Page) => page.getByRole("region", { name: "YouTube video" });

/** YouTube's player, as far as Pulsar uses it: a frame that says it is playing. */
const withYouTube = async (page: Page) => {
  await page.route("**/api/ytvideo?*", (r) => r.fulfill({ json: { videoId: "aaaaaaaaaaa", reason: "ok" } }));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
  await page.addInitScript(() => {
    localStorage.setItem("pulsar_quiz_skipped", "1");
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
        loadVideoById(v: { startSeconds?: number }) {
          this.at = v.startSeconds ?? 0;
          const w = window as unknown as { loaded?: { at: number }[]; ahead?(s: number): void };
          (w.loaded ??= []).push({ at: this.at });
          w.ahead = (s) => (this.at += s);
          setTimeout(() => this.o.events.onStateChange({ data: 1 }), 30);
        }
        playVideo() { this.o.events.onStateChange({ data: 1 }); }
        pauseVideo() { this.o.events.onStateChange({ data: 2 }); }
        stopVideo() {}
        seekTo(s: number) { this.at = s; }
        getCurrentTime() { return this.at; }
        getDuration() { return 230; }
      },
    };
  });
};

/** Whether the video is what is on top at nine places in it, and as big as it has to be. */
const seen = async (page: Page) => {
  const b = (await video(page).boundingBox())!;
  expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(200);
  return page.evaluate(({ x, y, width: w, height: h }) => [0.04, 0.5, 0.96].flatMap((i) => [0.04, 0.5, 0.96].map((j) => Boolean(document.elementFromPoint(x + w * i, y + h * j)?.closest(".video-well")))).every(Boolean), b);
};

const playTape = async (page: Page) => {
  await page.goto("/mixtapes/roller-rink");
  await page.getByRole("button", { name: "Play Roller rink" }).tap();
};

/** Everything there is to press whose middle is behind the video. */
const behind = (page: Page) =>
  page.evaluate(() => {
    const well = document.querySelector(".video-well")!;
    const w = well.getBoundingClientRect();
    return [...document.querySelectorAll("button:not(.clip-touch), a[href], input")].flatMap((el) => {
      const r = el.getBoundingClientRect();
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
      const shown = r.width > 1 && !el.closest("[inert]") && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      return shown && x > w.left && x < w.right && y > w.top && y < w.bottom ? [(el.getAttribute("aria-label") ?? el.textContent ?? "").trim()] : [];
    });
  });

for (const [name, width, height] of [["phone", 390, 844], ["small", 320, 568], ["turned on its side", 740, 360]] as const) {
  test(`YouTube's video has the sleeve's place, and nothing on top of it: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await withYouTube(page);
    await playTape(page);
    await page.getByRole("button", { name: /— open the player$/ }).tap();
    await expect(full(page)).toBeVisible();
    await expect(video(page)).toHaveClass(/is-docked/);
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
    await expect(video(page)).not.toHaveClass(/is-docked/);
    await page.waitForTimeout(300);
    expect(await seen(page)).toBe(true);
  });
}

for (const [name, width, height] of [["desktop", 1280, 800], ["tablet", 820, 1000]] as const) {
  test(`what is up next and what was kept stand clear of the video: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await withYouTube(page);
    await playTape(page);
    await expect(video(page)).toBeVisible();
    await page.getByRole("button", { name: "Up next", exact: true }).click();
    const queue = page.getByRole("group", { name: "Up next" });
    await expect(queue).toBeVisible();
    await page.waitForTimeout(500);
    const [q, v] = [(await queue.boundingBox())!, (await video(page).boundingBox())!];
    expect(q.y).toBeGreaterThan(0);
    expect(q.y + q.height).toBeLessThanOrEqual(v.y);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add Got to Be Real to a crate" }).click();
    const said = (await page.getByText(/^Added to/).boundingBox())!;
    expect(said.x + said.width).toBeLessThan(v.x);
    expect(await seen(page)).toBe(true);
  });
}


const SCREENS = [["phone", 390, 844], ["small", 320, 568], ["turned on its side", 740, 360], ["tablet", 820, 1000], ["laptop", 1280, 800], ["short laptop", 1280, 660]] as const;
for (const [name, width, height] of SCREENS) {
  test(`in Clips the video has the sleeve's place, and is behind and before nothing: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await withYouTube(page);
    await page.goto("/clips");
    const now = page.locator(".clip:not([inert])");
    await expect(now).toBeVisible();
    // A record or a pair: a guess has no picture (below).
    for (let i = 0; i < 4 && (await now.getAttribute("aria-label")) === "Name this record"; i++) {
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(700);
    }
    // It may well start by itself, and put the video where this was about to press.
    await expect(async () => {
      if (!(await video(page).isVisible())) await now.click({ position: { x: 30, y: Math.round(height * 0.3) }, timeout: 800 });
      await expect(video(page)).toHaveClass(/is-docked/, { timeout: 1_500 });
    }).toPass({ timeout: 12_000 });
    await page.waitForTimeout(500);
    expect(await behind(page)).toEqual([]);
    expect(await seen(page)).toBe(true);
    const [v, words] = [(await video(page).boundingBox())!, (await now.locator(".clip-foot").boundingBox())!];
    expect(v.y + v.height <= words.y || v.x + v.width <= words.x).toBe(true);
  });

  test(`the listening room's keys stand clear of the video: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await withYouTube(page);
    await playTape(page);
    await expect(video(page)).toBeVisible();
    await page.evaluate(() => document.querySelector<HTMLAnchorElement>('a[href="/listen"]')?.click());
    await expect(page.getByRole("group", { name: "Scene" })).toBeVisible();
    await page.waitForTimeout(700);
    expect((await behind(page)).filter((k) => /^(Player|Groove|Sand|4D)$/.test(k))).toEqual([]);
    // Nor do the words go up under the header to make room.
    expect((await page.locator(".room-words").boundingBox())!.y).toBeGreaterThan(60);
    for (const k of ["Player", "4D"]) await expect(page.getByRole("button", { name: k, exact: true })).toBeInViewport({ ratio: 1 });
    expect(await seen(page)).toBe(true);
  });
}

test("a song to be named by ear is never shown: it plays as a preview", async ({ page }) => {
  await withYouTube(page);
  let asked = 0;
  await page.route("**/api/ytvideo?*", (r) => (asked++, r.fulfill({ json: { videoId: "aaaaaaaaaaa", reason: "ok" } })));
  await page.goto("/clips");
  await page.getByRole("button", { name: "By ear" }).tap();
  const now = page.locator(".clip:not([inert])");
  await expect(now).toHaveAttribute("aria-label", "Name this record");
  asked = 0;
  await expect(async () => {
    const touch = now.locator(".clip-touch");
    if (!/^Pause/.test((await touch.getAttribute("aria-label"))!)) await touch.tap({ position: { x: 30, y: 200 }, timeout: 800 });
    await expect(touch).toHaveAttribute("aria-label", /^Pause/, { timeout: 1_500 });
  }).toPass({ timeout: 12_000 });
  await expect(video(page)).toBeHidden();
  expect(asked).toBe(0);
});

test("a sample is heard before what was made of it, however far into its song it is", async ({ page }) => {
  await withYouTube(page);
  await page.goto("/clips");
  await page.getByRole("button", { name: "Samples", exact: true }).tap();
  const now = page.locator(".clip:not([inert])");
  const loaded = () => page.evaluate(() => (window as unknown as { loaded?: { at: number }[] }).loaded ?? []);
  // One that was taken from past the first ten seconds.
  await expect(async () => {
    if (!(await loaded()).length) await now.click({ position: { x: 30, y: 200 }, timeout: 800 });
    else if ((await loaded()).at(-1)!.at < 10) await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(700);
    expect((await loaded()).at(-1)?.at ?? 0).toBeGreaterThanOrEqual(10);
  }).toPass({ timeout: 20_000 });
  const n = (await loaded()).length;
  await page.waitForTimeout(1_500);
  expect(await loaded()).toHaveLength(n);
  // It has had its turn.
  await page.evaluate(() => (window as unknown as { ahead(s: number): void }).ahead(11));
  await expect.poll(async () => (await loaded()).length).toBe(n + 1);
});

test("nor is it passed over when it is the first thing played", async ({ page }) => {
  await withYouTube(page);
  // Taken from 23 seconds into the one, heard 21 into the other.
  await page.goto("/clips?c=flip:lil-wayne:dr-carter:holy-thursday");
  const now = page.locator(".clip:not([inert])");
  await expect(now.getByRole("button", { name: /Holy Thursday/ }).first()).toBeVisible();
  const loaded = () => page.evaluate(() => ((window as unknown as { loaded?: { at: number }[] }).loaded ?? []).map((l) => l.at));
  await now.click({ position: { x: 30, y: 200 } });
  await expect.poll(loaded).toEqual([23.4]);
  await page.waitForTimeout(1_000);
  await page.evaluate(() => (window as unknown as { ahead(s: number): void }).ahead(11));
  await expect.poll(loaded).toEqual([23.4, 20.6]);
});

test("a tap to play a clip doesn't stop it for having just started by itself", async ({ page }) => {
  await withYouTube(page);
  let answer = () => {};
  const wanted = new Promise<void>((r) => (answer = r));
  let asked = 0;
  await page.route("**/api/ytvideo?*", async (r) => {
    asked++;
    await wanted;
    await r.fulfill({ json: { videoId: "aaaaaaaaaaa", reason: "ok" } });
  });
  await page.goto("/clips");
  await page.getByRole("button", { name: "Samples", exact: true }).tap();
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  const touch = page.locator(".clip:not([inert]) .clip-touch");
  await expect(touch).toHaveAccessibleName(/^Play /);
  // It is found while the tap is waiting to see whether it is one of two.
  await touch.click({ position: { x: 30, y: 200 } });
  answer();
  await expect(touch).toHaveAccessibleName(/^Pause /);
  await page.waitForTimeout(700);
  await expect(touch).toHaveAccessibleName(/^Pause /);
});
