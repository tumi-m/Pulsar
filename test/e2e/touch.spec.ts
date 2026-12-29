import { test, expect, devices, type Page } from "@playwright/test";

/**
 * Touch, specifically — mouse clicks never exercised these bugs, which is how
 * they shipped.
 *
 * 1. Tapping a release tile did nothing. A tap focuses the cover, focus
 *    revealed the play triangle under the finger between press and release,
 *    and the browser delivered the click to the wrapper (the two elements'
 *    common ancestor) instead of the cover button.
 * 2. The hidden quick-action bar still took taps: tapping near the top of a
 *    tile silently favourited it.
 * 3. A long-press revealed the controls under the finger while it was still
 *    down, and the click its release produced landed on them: a 700 ms hold
 *    played the record or opened its album at three of four places on a tile.
 *    A long-press is now a held key (docs/redesign.md §4.3): held state at
 *    450 ms, controls on release, and the release's click swallowed.
 */
// iPhone geometry and touch, but Chromium: the device preset defaults to
// WebKit, which the project's CI image doesn't install.
const { defaultBrowserType: _webkit, ...iphone } = devices["iPhone 13"];
void _webkit;
test.use({ ...iphone, browserName: "chromium" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pulsar_quiz_skipped", "1");
    localStorage.setItem("pulsar_onboarded", "1");
    // The player's <audio> is never in the document (new Audio()), so a query
    // can't see it: remember every media element anything asks to play.
    const media = new Set<HTMLMediaElement>();
    (window as unknown as { __media: Set<HTMLMediaElement> }).__media = media;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      media.add(this);
      return play.call(this);
    };
  });
});

test("tapping a release tile opens its album", async ({ page }) => {
  await page.goto("/");
  const cover = page.locator("button[aria-label*='Open album']").first();
  await cover.waitFor({ timeout: 15000 });
  await cover.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const box = (await cover.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator("[role=dialog][aria-label*=' by ']")).toHaveCount(1, { timeout: 5000 });
});

test("tapping the top of a tile doesn't hit its hidden buttons", async ({ page }) => {
  await page.goto("/");
  const cover = page.locator("button[aria-label*='Open album']").first();
  await cover.waitFor({ timeout: 15000 });
  const box = (await cover.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + 18);
  await page.waitForTimeout(800);
  const favs = await page.evaluate(() => JSON.parse(localStorage.getItem("pulsar_favorites_v1") || "[]").length);
  expect(favs).toBe(0);
});

/* ── Long-press: a held key, never a tap ─────────────────────── */

/** The app's own 24 s bed answers every preview lookup: offline, and real audio. */
async function servePreviews(page: Page) {
  await page.route("**/api/preview?*", (route) =>
    route.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3", source: "itunes" } })
  );
}

/** Where on the tile each hold lands, from the cover's centre (the audit's lpprobe points). */
const HOLDS: [string, number, number][] = [
  ["the centre", 0, 0],
  ["(-60, +60) from the centre", -60, 60],
  ["(+60, -60) from the centre", 60, -60],
];

/**
 * A tile whose cover is on screen, clear of the navbar and anything floating
 * over the grid, with every hold point landing on the tile itself.
 */
async function tileForHolds(page: Page) {
  await page.locator("[data-release-id] button[aria-label$='Open album']").first().waitFor({ timeout: 15000 });
  // The first tiles are on screen in the server's HTML; a press before React
  // has attached its handlers is a plain tap.
  await page.waitForFunction(() => {
    const tile = document.querySelector("[data-release-id]");
    return tile !== null && Object.keys(tile).some((k) => k.startsWith("__reactProps"));
  });
  // The wall begins a hero, a shelf and a row of tapes down the page. The last
  // word on where it is belongs to whatever loads above it: look again if it moved.
  await page.locator("[data-release-id]").first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForTimeout(300);
  for (let attempt = 0; attempt < 6; attempt++) {
    // A finger landing mid-scroll is a scroll catch, not a press (lib/busy).
    await page.waitForFunction(() => !document.documentElement.hasAttribute("data-scrolling"));
    const found = await page.evaluate((offsets) => {
      for (const tile of document.querySelectorAll<HTMLElement>("[data-release-id]")) {
        const cover = tile.querySelector<HTMLElement>("button[aria-label$='Open album']");
        if (!cover) continue;
        const r = cover.getBoundingClientRect();
        if (r.width < 140 || r.height < 140 || r.top < 70 || r.bottom > innerHeight - 70) continue;
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        const clear = offsets.every(([, dx, dy]) => {
          const hit = document.elementFromPoint(cx + dx, cy + dy);
          return hit !== null && tile.contains(hit);
        });
        if (clear) return { id: tile.dataset.releaseId!, cx, cy, top: r.top };
      }
      return null;
    }, HOLDS);
    if (found) {
      await page.waitForFunction(() => !document.documentElement.hasAttribute("data-scrolling"));
      return found;
    }
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(400);
  }
  throw new Error("no tile fully on screen to hold");
}

/** Hold a finger down at (x, y) for `ms`, then lift it — a real touch, through CDP. */
async function hold(page: Page, x: number, y: number, ms = 700) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Did anything activate? Media playing, a dialog open, a favourite added. */
async function activations(page: Page) {
  return page.evaluate(() => ({
    // Any media element that was asked to play and is playing a real source
    // (the player's audio unlock primes with a silent data: clip; that is not
    // playback).
    playing: [
      ...(window as unknown as { __media: Set<HTMLMediaElement> }).__media,
      ...document.querySelectorAll<HTMLMediaElement>("audio, video"),
    ].filter((m) => !m.paused && !String(m.currentSrc || m.src).startsWith("data:")).length,
    dialogs: document.querySelectorAll("[role=dialog]").length,
    favourites: JSON.parse(localStorage.getItem("pulsar_favorites_v1") || "[]").length as number,
  }));
}

for (const [where, dx, dy] of HOLDS) {
  test(`a 700 ms hold at ${where} activates nothing, and reveals the play key`, async ({ page }) => {
    await servePreviews(page);
    await page.goto("/");
    const t = await tileForHolds(page);
    const tile = page.locator(`[data-release-id="${t.id}"]`);

    await hold(page, t.cx + dx, t.cy + dy);
    await page.waitForTimeout(800);
    expect(await activations(page)).toEqual({ playing: 0, dialogs: 0, favourites: 0 });

    // The controls arrived on release, and they are live now.
    const key = tile.locator("button.tile-ctrl-play");
    await expect(key).toHaveAttribute("aria-label", "Play preview");
    await expect(key).toHaveCSS("opacity", "1");
    await expect(key).toHaveCSS("pointer-events", "auto");
    await expect(tile.getByRole("button", { name: "Add to favorites" })).toHaveCSS("opacity", "1");

    // A tap on the revealed key plays — the guard let go of the next touch.
    const box = (await key.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect
      .poll(
        async () =>
          (await activations(page)).playing > 0 || (await key.getAttribute("aria-label")) === "Pause",
        { timeout: 10000 }
      )
      .toBe(true);
    // Playing from the key never opens the album.
    expect((await activations(page)).dialogs).toBe(0);
  });
}

test("a hold on the top strip, where the quick keys appear, favourites nothing", async ({ page }) => {
  await servePreviews(page);
  await page.goto("/");
  const t = await tileForHolds(page);
  // 18 px into the cover, on its centre line: under the heart once revealed.
  await hold(page, t.cx, t.top + 18);
  await page.waitForTimeout(800);
  expect(await activations(page)).toEqual({ playing: 0, dialogs: 0, favourites: 0 });
});

test("the tile shows it is held while the finger is down, and nothing is revealed yet", async ({ page }) => {
  await page.goto("/");
  const t = await tileForHolds(page);
  const tile = page.locator(`[data-release-id="${t.id}"]`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: t.cx, y: t.cy }] });
  await page.waitForTimeout(650);
  await expect(tile).toHaveAttribute("data-held", "");
  // Nothing under the finger while it is down.
  await expect(tile.locator("button.tile-ctrl-play")).toHaveCSS("pointer-events", "none");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await expect(tile).not.toHaveAttribute("data-held", "");
});

test("a finger that moves is scrolling: no hold, no reveal", async ({ page }) => {
  await page.goto("/");
  const t = await tileForHolds(page);
  const tile = page.locator(`[data-release-id="${t.id}"]`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: t.cx, y: t.cy }] });
  await page.waitForTimeout(100);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: t.cx, y: t.cy - 30 }] });
  await page.waitForTimeout(600);
  await expect(tile).not.toHaveAttribute("data-held", "");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(500);
  await expect(tile.locator("button.tile-ctrl-play")).toHaveCSS("pointer-events", "none");
  expect((await activations(page)).dialogs).toBe(0);
});

test("after a long-press, the next tap on the cover still opens the album", async ({ page }) => {
  await servePreviews(page);
  await page.goto("/");
  const t = await tileForHolds(page);
  await hold(page, t.cx, t.cy);
  await page.waitForTimeout(600);
  expect((await activations(page)).dialogs).toBe(0);
  // Lower left of the cover: not a control, so it is a plain cover tap.
  await page.touchscreen.tap(t.cx - 60, t.cy + 60);
  await expect(page.locator("[role=dialog][aria-label*=' by ']")).toHaveCount(1, { timeout: 5000 });
});
