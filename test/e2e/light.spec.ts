import { devices, expect, test, type CDPSession, type Page } from "@playwright/test";

/**
 * Light enough for a phone. Milliseconds say more about the machine the tests
 * are on than about the page, so these count what the browser is made to do:
 * how many elements it goes over again at a touch. It was all of them at every
 * one of these, and that was the better part of the stutter.
 */

const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
void _;
test.use({ ...phone });

const wav = (() => {
  const n = 8000 * 30;
  const b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  return b;
})();

type Event = { name: string; ts: number; dur?: number; args: { elementCount?: number; data?: { type?: string } } };

/** What the browser did while `act` was going on. */
async function watch(cdp: CDPSession, act: () => Promise<unknown>): Promise<Event[]> {
  const events: Event[] = [];
  const take = (e: { value: unknown[] }) => void events.push(...(e.value as Event[]));
  cdp.on("Tracing.dataCollected", take);
  await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline"] } });
  await act();
  const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.end");
  await done;
  cdp.off("Tracing.dataCollected", take);
  return events.sort((a, b) => a.ts - b.ts);
}

/** The most elements it went over in one go. */
const most = async (cdp: CDPSession, act: () => Promise<unknown>): Promise<number> =>
  Math.max(0, ...(await watch(cdp, act)).filter((e) => e.name === "UpdateLayoutTree").map((e) => e.args.elementCount ?? 0));

/** The third tile's own play key. A finger has to hold the tile to see it, which isn't what is being counted. */
async function play(page: Page) {
  await page.locator("button.tile-ctrl-play").nth(2).evaluate((e: HTMLElement) => e.click());
  await expect(page.getByRole("button", { name: /open the player$/ }).first()).toBeVisible();
}

async function wall(page: Page): Promise<{ cdp: CDPSession; everything: number }> {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/light.wav" } }));
  await page.route("**/light.wav", (r) => r.fulfill({ contentType: "audio/wav", headers: { "Accept-Ranges": "bytes" }, body: wav }));
  await page.goto("/");
  await expect(page.locator(".tile").nth(8)).toBeAttached();
  await page.locator(".tile").nth(2).scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  return { cdp: await page.context().newCDPSession(page), everything: await page.evaluate(() => document.querySelectorAll("body *").length) };
}

test("a play key, and a scroll, don't have the whole page gone over again", async ({ page }) => {
  const { cdp, everything } = await wall(page);
  const scroll = await most(cdp, async () => {
    await page.evaluate(() => scrollBy(0, 60));
    await page.waitForTimeout(500);
  });
  expect(scroll).toBeLessThan(everything / 5);

  const playing = await most(cdp, async () => {
    await play(page);
    await page.waitForTimeout(1200);
  });
  expect(playing).toBeLessThan(everything / 5);
});

test("nor does a record, opening or closing", async ({ page }) => {
  const { cdp, everything } = await wall(page);
  const open = await most(cdp, async () => {
    await page.locator(".tile").nth(2).locator(".tile-btn").tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(1200);
  });
  expect(open).toBeLessThan(everything / 5);
  const close = await most(cdp, async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.waitForTimeout(600);
  });
  expect(close).toBeLessThan(everything / 5);
});

test("a tapped record sets off at once: nothing is measured in the tap, and the page isn't pinned until it is up", async ({ page }) => {
  const { cdp } = await wall(page);
  const pinned = () => page.evaluate(() => document.body.style.position === "fixed");
  const events = await watch(cdp, async () => {
    await page.locator(".tile").nth(2).locator(".tile-btn").tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await pinned()).toBe(false);
    await page.waitForTimeout(500);
  });
  // Between the click and the frame it makes, whatever script asks the size of
  // is worked out on the spot, and again for everything that changes after it.
  const click = events.find((e) => e.name === "EventDispatch" && e.args.data?.type === "click")!;
  const frame = events.find((e) => e.name === "FireAnimationFrame" && e.ts > click.ts)!;
  const script = events.filter((e) => /^(FunctionCall|EventDispatch|RunMicrotasks)$/.test(e.name) && e.ts >= click.ts && e.ts < frame.ts);
  const asked = events.filter((e) => e.name === "UpdateLayoutTree" && script.some((s) => e.ts >= s.ts && e.ts < s.ts + (s.dur ?? 0)));
  expect(asked.reduce((sum, e) => sum + (e.args.elementCount ?? 0), 0)).toBeLessThan(40);

  await expect.poll(pinned).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await pinned()).toBe(false);
});

test("a tile is the same size before it is seen as after, so the wall never jumps", async ({ page }) => {
  await wall(page);
  // One well below the screen, by its number: more are added as it comes up.
  const last = page.locator(".tile").nth((await page.locator(".tile").count()) - 6);
  const size = () => last.evaluate((e) => [Math.round((e as HTMLElement).offsetWidth), Math.round((e as HTMLElement).offsetHeight)]);
  const before = await size();
  await last.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  expect(await size()).toEqual(before);
});

test("what the full player covers has a rest, and is back before it can be seen", async ({ page }) => {
  await wall(page);
  await play(page);
  await page.getByRole("button", { name: /open the player$/ }).first().tap();
  const full = page.getByRole("dialog", { name: /^Now playing/ });
  await expect(full).toBeVisible();
  const main = () => page.evaluate(() => getComputedStyle(document.querySelector("main")!).opacity);
  await expect.poll(main).toBe("0");

  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: 200, y }] });
  await touch("touchStart", 60);
  for (let y = 70; y <= 200; y += 10) await touch("touchMove", y);
  expect(await main()).toBe("1");
  await page.waitForTimeout(1200);
  expect(await main()).toBe("1");
  for (let y = 190; y >= 60; y -= 10) await touch("touchMove", y);
  await touch("touchEnd");
  await expect.poll(main).toBe("0");

  await page.keyboard.press("Escape");
  await expect.poll(main).toBe("1");
  await expect(full).toHaveCount(0);
});
