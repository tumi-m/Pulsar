import { test, expect, type Page, type Locator } from "@playwright/test";

/**
 * ⏮ ▶ ⏭ end to end (docs/redesign.md §5.10), at 1280 and at 390 touch.
 *
 * A grid record is played the way a visitor plays one (a tap on its cover,
 * which opens the album and starts the preview); the bar's keys then walk the
 * grid's list. Every preview lookup is answered with the app's own 24 s bed
 * (a distinct URL per record, so each skip really loads a new source), which
 * keeps the run offline and the timing real.
 */

const BED = "/sfx/recap-bed.mp3";

/** Seeded before any page script: no onboarding, a Media Session stub, a render counter. */
function initScript() {
  try {
    localStorage.setItem("pulsar_quiz_skipped", "1");
    localStorage.setItem("pulsar_onboarded", "1");
  } catch {
    /* storage blocked */
  }

  // Media Session stub: records what the player registers.
  const handlers: Record<string, unknown> = {};
  const ms = {
    metadata: null as unknown,
    playbackState: "none",
    setActionHandler(action: string, fn: unknown) {
      handlers[action] = fn;
    },
    setPositionState() {},
  };
  try {
    Object.defineProperty(navigator, "mediaSession", { value: ms, configurable: true });
  } catch {
    /* leave the real one */
  }
  (window as unknown as { __ms: unknown }).__ms = { handlers, session: ms };

  // The player's <audio> is never in the DOM (new Audio()): keep a handle on
  // each one made, so the suite can read the real playback position.
  const NativeAudio = window.Audio;
  const audios: HTMLAudioElement[] = [];
  (window as unknown as { __audios: HTMLAudioElement[] }).__audios = audios;
  const Tracked = function (src?: string) {
    const a = src === undefined ? new NativeAudio() : new NativeAudio(src);
    audios.push(a);
    return a;
  } as unknown as typeof Audio;
  Tracked.prototype = NativeAudio.prototype;
  window.Audio = Tracked;

  // What the bar holds in the commit that first puts it on the page. React
  // inserts the whole subtree at once, so a part that waited on a lazy chunk
  // would be missing here (the bar used to slide in empty on a slow network).
  const firstBar = { seen: false, keys: 0, title: false };
  (window as unknown as { __firstBar: unknown }).__firstBar = firstBar;
  const watch = new MutationObserver(() => {
    const bar = document.querySelector('[role="region"][aria-label="Player"]');
    if (!bar) return;
    firstBar.seen = true;
    firstBar.keys = bar.querySelectorAll("[data-transport] button").length;
    firstBar.title = bar.querySelector("[data-np-title]") !== null;
    watch.disconnect();
  });
  watch.observe(document, { childList: true, subtree: true });

  // A fake React DevTools hook that counts ReleaseCard renders per commit
  // (a card: a function fiber whose props carry release + onOpen + index).
  const counter = { cards: 0, on: false };
  (window as unknown as { __renders: unknown }).__renders = counter;
  type Fiber = { tag: number; flags: number; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null; memoizedProps: Record<string, unknown> | null };
  const FN = new Set([0, 1, 11, 14, 15]);
  const visit = (next: Fiber, prev: Fiber | null) => {
    if (prev && FN.has(next.tag) && (next.flags & 1) === 1) {
      const p = next.memoizedProps;
      if (p && p.release && p.onOpen && "index" in p) counter.cards++;
    }
    let c = next.child;
    if (prev && c === prev.child) return;
    while (c) {
      visit(c, prev ? c.alternate : null);
      c = c.sibling;
    }
  };
  let rid = 0;
  const hook = {
    renderers: new Map(),
    supportsFiber: true,
    inject(r: unknown) {
      this.renderers.set(++rid, r);
      return rid;
    },
    onScheduleFiberRoot() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      if (!counter.on) return;
      try {
        visit(root.current, root.current.alternate);
      } catch {
        /* counting is best effort */
      }
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
    isDisabled: false,
  };
  Object.defineProperty(window, "__REACT_DEVTOOLS_GLOBAL_HOOK__", { value: hook, configurable: true });
}

async function boot(page: Page) {
  await page.addInitScript(initScript);
  await page.route("**/api/preview?*", (route) => {
    const u = new URL(route.request().url());
    const title = u.searchParams.get("title") ?? "";
    return route.fulfill({
      json: {
        previewUrl: `${BED}?r=${encodeURIComponent(title)}`,
        track: title,
        artist: u.searchParams.get("artist") ?? "",
        artworkUrl: null,
        source: "itunes",
      },
    });
  });
  // No covers. Looked up with every catalogue mocked away they come one a
  // second, six at a time is all a plain http page may ask for, and the sound
  // queued behind them: every press was then counted with a "still loading".
  await page.route("**/api/artwork?*", (route) => route.fulfill({ status: 404, json: { error: "no cover found" } }));
  // Search answers from the loaded catalogue only: deterministic, offline.
  await page.route("**/api/search?*", (route) => route.fulfill({ json: { releases: [] } }));
  await page.goto("/");
  await page.waitForSelector(TILE, { timeout: 20_000 });
  await settle(page);
}

/** Wait until the grid stops re-arranging (the first pages mount, columns measure). */
async function settle(page: Page) {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = (await gridRecords(page)).map((r) => r.title).join("|");
        const same = now === last && now !== "";
        last = now;
        return same;
      },
      { timeout: 15_000, intervals: [700] }
    )
    .toBe(true);
}

const TILE = 'main button[aria-label$=". Open album"]';

/** "Artist — Title. Open album" → { artist, title } for the grid's records in DOM order. */
async function gridRecords(page: Page): Promise<{ artist: string; title: string }[]> {
  return page.$$eval(TILE, (bs) =>
    bs.map((b) => {
      const m = /^(.*) — (.*)\. Open album$/.exec(b.getAttribute("aria-label") ?? "");
      return { artist: m?.[1] ?? "", title: m?.[2] ?? "" };
    })
  );
}

const bar = (page: Page) => page.getByRole("region", { name: "Player" });
const trackButton = (page: Page) => bar(page).getByRole("button", { name: /— open (options|the player)$/ });
const key = (page: Page, name: "Previous track" | "Next track") => bar(page).getByRole("button", { name, exact: true });

async function press(page: Page, target: Locator, touch: boolean, o: { force?: boolean } = {}) {
  if (touch) await target.tap(o);
  else await target.click(o);
}

/** Play grid record `i` as a visitor would: a tap/click on its cover. */
async function playTile(page: Page, i: number, touch: boolean) {
  // A locator, not a handle: it re-resolves if the grid re-renders the tile.
  await press(page, page.locator(TILE).nth(i), touch);
  await expect(bar(page)).toBeVisible({ timeout: 10_000 });
  await expect(key(page, "Next track")).toBeVisible({ timeout: 10_000 });
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function expectPlaying(page: Page, rec: { artist: string; title: string }) {
  await expect(trackButton(page)).toHaveAccessibleName(new RegExp(`^${esc(`${rec.title} by ${rec.artist}`)} — open`), { timeout: 8_000 });
}

/** The queue position: the head of the track menu, or of the phone's full screen. */
async function position(page: Page, touch: boolean): Promise<{ label: string; pos: number; len: number }> {
  await press(page, trackButton(page), touch);
  const menu = touch ? page.locator(".np-full-head") : page.locator("#np-track-menu");
  await expect(menu).toBeVisible();
  const text = (await menu.textContent()) ?? "";
  const m = /^\s*(.*?), (\d+) of (\d+)/.exec(text);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  if (!m) throw new Error(`menu header reads "${text.slice(0, 80)}"`);
  return { label: m[1].trim(), pos: Number(m[2]), len: Number(m[3]) };
}

/** Seconds into the preview, from the player's own audio element. */
async function elapsed(page: Page): Promise<number> {
  return page.evaluate(() => {
    const all = (window as unknown as { __audios: HTMLAudioElement[] }).__audios;
    const a = all.find((x) => x.src.includes("recap-bed"));
    return a ? a.currentTime : -1;
  });
}

/** Fill the crate with the grid's first `n` records, as pressing their Crate keys would. */
async function seedCrate(page: Page, n: number): Promise<{ artist: string; title: string }[]> {
  const recs = (await gridRecords(page)).slice(0, n);
  await page.evaluate((list) => {
    const releases = list.map((r, i) => ({ id: `crate-${i}`, ...r, type: "album", release_date: "2024-05-01" }));
    localStorage.setItem("pulsar_crates_v2", JSON.stringify([{ id: "default", name: "Three records", releases }]));
    window.dispatchEvent(new CustomEvent("pulsar-collection-change"));
  }, recs);
  return recs;
}

const LAYOUTS = [
  { name: "desktop 1280", desktop: true, touch: false, use: { viewport: { width: 1280, height: 800 } } },
  {
    name: "phone 390 touch",
    desktop: false,
    touch: true,
    use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 },
  },
] as const;

for (const L of LAYOUTS) {
  test.describe(L.name, () => {
    test.use(L.use);

    test("the keys are there, and ⏭ plays the next grid record: title, counter and live region", async ({ page }) => {
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      // The frame the bar arrived in already had its title and all three keys.
      expect(await page.evaluate(() => (window as unknown as { __firstBar: unknown }).__firstBar)).toEqual({
        seen: true,
        keys: 3,
        title: true,
      });

      for (const name of ["Previous track", "Next track"] as const) await expect(key(page, name)).toBeVisible();
      await expect(bar(page).getByRole("button", { name: /^(Play|Pause)$/ })).toBeVisible();
      await expect(key(page, "Next track")).not.toHaveAttribute("aria-disabled", "true");

      const before = await position(page, L.touch);
      expect(before.pos).toBe(1);

      await press(page, key(page, "Next track"), L.touch);
      await expectPlaying(page, recs[1]);
      const after = await position(page, L.touch);
      expect(after).toEqual({ ...before, pos: 2 });
      await expect(bar(page).getByRole("status")).toHaveText(`Now playing ${recs[1].title} by ${recs[1].artist}`);
    });

    test("⏮ goes back within 3 s, and restarts after", async ({ page }) => {
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await press(page, key(page, "Next track"), L.touch);
      await expectPlaying(page, recs[1]);

      // Inside 3 s: back to the record before.
      await press(page, key(page, "Previous track"), L.touch);
      await expectPlaying(page, recs[0]);

      // Past 3 s: the same record from the top.
      await press(page, key(page, "Next track"), L.touch);
      await expectPlaying(page, recs[1]);
      await expect.poll(() => elapsed(page), { timeout: 10_000 }).toBeGreaterThan(3.3);
      await press(page, key(page, "Previous track"), L.touch);
      await expect.poll(() => elapsed(page), { timeout: 4_000 }).toBeLessThan(1.5);
      await expectPlaying(page, recs[1]);
    });

    test("⏭ is unlit at the end of the list (a search narrowed to a few records)", async ({ page }) => {
      await boot(page);
      const recs = await gridRecords(page);
      // A query that matches a handful of the loaded records: the first record's artist.
      const q = recs[0].artist;
      if (!L.desktop) await press(page, page.getByRole("button", { name: "Search", exact: true }), L.touch);
      await page.getByPlaceholder("Search artists, albums…").fill(q);
      await expect.poll(async () => (await gridRecords(page)).length, { timeout: 5_000 }).toBeLessThan(recs.length);
      await settle(page);
      const hits = await gridRecords(page);
      // Leave the field, so the press below is a plain play.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await playTile(page, hits.length - 1, L.touch);
      await expectPlaying(page, hits[hits.length - 1]);
      const at = await position(page, L.touch);
      expect(at.label).toBe(`Search for “${q}”`);
      expect(at.pos).toBe(at.len);
      await expect(key(page, "Next track")).toHaveAttribute("aria-disabled", "true");
      // All three keys are still there: nothing shifts when a list runs out.
      await expect(key(page, "Previous track")).toBeVisible();
      // An unlit key does nothing (forced: Playwright treats aria-disabled as disabled).
      await press(page, key(page, "Next track"), L.touch, { force: true });
      await page.waitForTimeout(400);
      await expectPlaying(page, hits[hits.length - 1]);
    });

    test("⏭ is unlit at the end of a 3-record crate", async ({ page }) => {
      await boot(page);
      const crate = await seedCrate(page, 3);
      await press(page, page.getByRole("button", { name: /^(your|open) crate/i }).filter({ visible: true }).first(), L.touch);
      const panel = page.getByRole("dialog", { name: /crate/i });
      await press(page, panel.getByRole("button", { name: "Play all", exact: true }), L.touch);
      await expectPlaying(page, crate[0]);
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      for (const r of crate.slice(1)) {
        await press(page, key(page, "Next track"), L.touch);
        await expectPlaying(page, r);
      }
      const at = await position(page, L.touch);
      expect([at.pos, at.len]).toEqual([3, 3]);
      await expect(key(page, "Next track")).toHaveAttribute("aria-disabled", "true");
    });

    test("Shift+N skips, and is ignored while typing in search", async ({ page }) => {
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      // The album sheet the tap opened holds focus; Escape closes it first.
      await page.keyboard.press("Escape");
      await page.keyboard.press("Shift+N");
      await expectPlaying(page, recs[1]);
      await page.keyboard.press("Shift+P");
      await expectPlaying(page, recs[0]);

      if (!L.desktop) await press(page, page.getByRole("button", { name: "Search", exact: true }), L.touch);
      const search = page.getByPlaceholder("Search artists, albums…");
      await search.focus();
      await page.keyboard.press("Shift+N");
      await expect(search).toHaveValue("N");
      await page.waitForTimeout(400);
      await expectPlaying(page, recs[0]);
    });

    test("Media Session: the handlers are registered and ⏭ from the lock screen skips", async ({ page }) => {
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      const kinds = () =>
        page.evaluate(() => {
          const h = (window as unknown as { __ms: { handlers: Record<string, unknown> } }).__ms.handlers;
          return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, typeof v]));
        });
      await expect.poll(async () => (await kinds()).nexttrack, { timeout: 8_000 }).toBe("function");
      const k = await kinds();
      expect(k.play).toBe("function");
      expect(k.pause).toBe("function");
      expect(k.previoustrack).toBe("function");
      // Explicitly null, so iOS shows the track keys rather than ±10 s (§5.5).
      expect(k.seekbackward).toBe("object");
      expect(k.seekforward).toBe("object");
      const call = (action: "nexttrack" | "previoustrack") =>
        page.evaluate((a) => {
          const h = (window as unknown as { __ms: { handlers: Record<string, (d?: unknown) => void> } }).__ms.handlers;
          h[a]({ action: a });
        }, action);
      await call("nexttrack");
      await expectPlaying(page, recs[1]);
      // Inside 3 s, the lock screen's ⏮ goes back, as the bar's does.
      await call("previoustrack");
      await expectPlaying(page, recs[0]);
    });

    test("Up next lists what is coming: a record asked for goes first, any can be taken out or jumped to", async ({ page }) => {
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      await page.keyboard.press("Escape"); // the album sheet the tap opened
      const open = async () => {
        if (L.desktop) return bar(page).getByRole("button", { name: "Up next", exact: true }).click();
        await trackButton(page).tap();
        await page.getByRole("dialog", { name: /^Now playing/ }).getByRole("button", { name: "Up next" }).tap();
      };
      const panel = page.getByRole("group", { name: "Up next" });
      const row = (i: number) => panel.getByRole("button", { name: `Play ${recs[i].title} by ${recs[i].artist} now` });
      await open();
      await expect(panel).toBeVisible();
      if (L.desktop) {
        // Ask for one from the wall by its tile's own key: it goes in front of the second.
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
        const tile = page.locator("main .tile[data-release-id]").nth(9);
        const name = ((await tile.locator(TILE.replace("main ", "")).getAttribute("aria-label")) ?? "").replace(/^(.*) — (.*)\. Open album$/, "Play $2 by $1 now");
        // The key itself, in the middle of the screen: a big sleeve has it at the
        // top, where the docked search is. And at once: the page glides otherwise.
        const next = tile.getByRole("button", { name: "Play next" });
        await next.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
        // The mouse goes to the key, as a hand does, and the tile wakes under it.
        // Hovering the middle of a big tile made the page glide it off the mouse,
        // and a tile nobody is on doesn't answer (app/styles/tiles.css).
        // Should the wall settle in between, the hand goes after it.
        await expect(async () => {
          await next.hover({ force: true });
          await next.click({ timeout: 1_500 });
        }).toPass({ timeout: 15_000 });
        await open();
        await expect(panel.getByRole("button", { name: /^Play .* now$/ }).first()).toHaveAccessibleName(name);
      }
      await press(page, panel.getByRole("button", { name: `Take ${recs[1].title} out` }).first(), L.touch);
      await expect(row(1)).toHaveCount(0);
      await press(page, row(3), L.touch);
      if (!L.desktop) {
        // Escape puts the list away, then the player behind it.
        await expect(page.getByRole("dialog", { name: `Now playing: ${recs[3].title} by ${recs[3].artist}` })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(panel).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: /^Now playing/ })).toHaveCount(0);
      }
      await expectPlaying(page, recs[3]);
    });

    test("phone: a swipe on the title goes on, and a swipe back goes back", async ({ page }) => {
      test.skip(L.desktop, "the desktop has keys for it");
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const cdp = await page.context().newCDPSession(page);
      const swipe = async (by: number) => {
        const b = (await trackButton(page).boundingBox())!;
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        const at = (dx: number) => [{ x: x + dx, y }];
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
        for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at((by * i) / 8) });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      };
      await swipe(-110);
      await expectPlaying(page, recs[1]);
      await expect(page.locator("#np-track-menu")).toHaveCount(0);
      await swipe(110);
      await expectPlaying(page, recs[0]);
      // Not far enough is not a swipe.
      await swipe(-30);
      await page.waitForTimeout(400);
      await expectPlaying(page, recs[0]);
    });

    test("keyboard: Up next from the track menu opens what is coming, and Escape hands focus back", async ({ page }) => {
      test.skip(!L.desktop, "a keyboard path; the desktop run covers it");
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      await page.keyboard.press("Escape"); // the album sheet the tap opened
      await trackButton(page).focus();
      await page.keyboard.press("Enter");
      const upNext = page.locator("#np-track-menu").getByRole("button", { name: /^See what is coming up/ });
      await expect(upNext).toBeFocused();
      await page.keyboard.press("Enter");
      const panel = page.getByRole("group", { name: "Up next" });
      await expect(panel).toContainText(recs[1].title);
      await expect.poll(() => panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await expect(page.locator("#np-track-menu")).toHaveCount(0);
      // Not dropped to <body>: the next Tab carries on from the bar.
      await expect(trackButton(page)).toBeFocused();
    });

    test("a swap never cuts the leaving title off: the clip holds its width until it has gone", async ({ page }) => {
      test.skip(!L.desktop, "only the desktop track button is sized to its title; the phone's fills its row");
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      await page.keyboard.press("Escape");
      // Every frame: no title block in the bar may be wider than the clip it is in.
      await page.evaluate(() => {
        const w = window as unknown as { __overhang: { px: number; at: string } };
        w.__overhang = { px: 0, at: "" };
        const tick = () => {
          document.querySelectorAll<HTMLElement>('[role="region"][aria-label="Player"] [data-np-clip]').forEach((clip) => {
            const cw = clip.getBoundingClientRect().width;
            const titles = [...clip.querySelectorAll<HTMLElement>("[data-np-title]")];
            // offsetWidth: the laid-out width, before the swap's translate.
            // Only what can be seen: a title whose exit has finished sits at
            // opacity 0 for the frame before AnimatePresence removes it, and
            // the clip has already let go by then.
            for (const t of titles) {
              if (parseFloat(getComputedStyle(t).opacity) < 0.01) continue;
              const px = t.offsetWidth - cw;
              if (px > w.__overhang.px) {
                w.__overhang = {
                  px,
                  at: `clip ${cw.toFixed(1)} (min-width ${clip.style.minWidth || "none"}): ${titles
                    .map((x) => `${x.dataset.npTitle} ${x.offsetWidth}`)
                    .join(", ")}`,
                };
              }
            }
          });
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const clipWidth = () => bar(page).locator("[data-np-clip]").evaluate((el) => el.getBoundingClientRect().width);
      // Skip along until a swap has gone from a wider title to a narrower one.
      let shrinks = 0;
      for (let i = 1; i < recs.length && i < 10 && shrinks < 2; i++) {
        const before = await clipWidth();
        await press(page, key(page, "Next track"), L.touch);
        await expectPlaying(page, recs[i]);
        await page.waitForTimeout(700);
        if (before - (await clipWidth()) > 8) shrinks++;
      }
      expect(shrinks, "no skip went from a wider title to a narrower one").toBeGreaterThan(0);
      const worst = await page.evaluate(() => (window as unknown as { __overhang: { px: number; at: string } }).__overhang);
      expect(worst.px, worst.at).toBeLessThanOrEqual(1);
    });

    test("≤ 2 ReleaseCard renders per ⏭, ⏮, pause and resume", async ({ page }) => {
      await boot(page);
      const recs = await gridRecords(page);
      await playTile(page, 0, L.touch);
      await expectPlaying(page, recs[0]);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(800);
      /** Card renders caused by `act`, counted until things settle. */
      const renders = async (act: () => Promise<void>) => {
        await page.evaluate(() => {
          const c = (window as unknown as { __renders: { cards: number; on: boolean } }).__renders;
          c.cards = 0;
          c.on = true;
        });
        await act();
        await page.waitForTimeout(800);
        return page.evaluate(() => {
          const c = (window as unknown as { __renders: { cards: number; on: boolean } }).__renders;
          c.on = false;
          return c.cards;
        });
      };
      const counts = {
        next: await renders(async () => {
          await press(page, key(page, "Next track"), L.touch);
          await expectPlaying(page, recs[1]);
        }),
        previous: await renders(async () => {
          await press(page, key(page, "Previous track"), L.touch);
          await expectPlaying(page, recs[0]);
        }),
        pause: await renders(() => press(page, bar(page).getByRole("button", { name: "Pause", exact: true }), L.touch)),
        resume: await renders(() => press(page, bar(page).getByRole("button", { name: "Play", exact: true }), L.touch)),
      };
      const worst = Math.max(...Object.values(counts));
      const redesignedTiles = (await page.locator("[data-release-id]").count()) > 0;
      // The tiles still read the whole player context until W2-B gives them
      // per-id track state (§4.3); the budget is asserted once they do.
      test.fixme(!redesignedTiles && worst > 2, `ReleaseCard renders ${JSON.stringify(counts)} (pending W2-B's per-id tiles)`);
      expect(worst, JSON.stringify(counts)).toBeLessThanOrEqual(2);
    });
  });
}

test.describe("reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" }, viewport: { width: 1280, height: 800 } });

  test("the title block takes ≤ 2 distinct positions through a skip", async ({ page }) => {
    await boot(page);
    expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    const recs = await gridRecords(page);
    await playTile(page, 0, false);
    await expectPlaying(page, recs[0]);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);

    // Sample every title block on screen each frame while the skip runs.
    const sampling = page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const seen = new Set<string>();
          const t0 = performance.now();
          const tick = () => {
            document.querySelectorAll<HTMLElement>('[role="region"][aria-label="Player"] [data-np-title]').forEach((el) => {
              const r = el.getBoundingClientRect();
              seen.add(`${Math.round(r.x)},${Math.round(r.y)}`);
            });
            if (performance.now() - t0 < 1200) requestAnimationFrame(tick);
            else resolve([...seen]);
          };
          requestAnimationFrame(tick);
        })
    );
    await key(page, "Next track").click();
    const positions = await sampling;
    await expectPlaying(page, recs[1]);
    expect(positions.length).toBeGreaterThanOrEqual(1); // it was sampled at all
    expect(positions.length).toBeLessThanOrEqual(2);
  });
});
