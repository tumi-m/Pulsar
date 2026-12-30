import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { CATALOG } from "../../lib/catalog";
import { recordKey } from "../../lib/identity";

/** A station from a record, and the back of its sleeve. The model's answers are canned; everything they are done with is real. */
const SIZES = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

const song = (n: number) => ({
  release: { id: `sample:band-${n}:song-${n}`, artist: `Band ${n}`, title: `Song ${n}`, type: "single", release_date: "1999-01-01", genre: null, mood: null, artwork_url: null, label: null, curator_note: null, spotify_url: null, apple_music_url: null, soundcloud_url: null, tidal_url: null, youtube_music_url: null },
  why: `Because of number ${n}`,
});

/** The backs already printed (lib/liner/book.json): one is on its page from the start, and has no button to press. */
const book = JSON.parse(readFileSync(join(__dirname, "../../lib/liner/book.json"), "utf8")) as Record<string, { paragraphs: string[] }>;
const pageOf = (r: { artist: string; title: string }) => book[recordKey(r.artist, r.title)];
const PUNISHER = CATALOG.find((r) => r.id === "exp-139")!;
/** Not one of the shop's own, so never in the book: test/e2e/fetch-mock.cjs is where it is found. */
const UNPRINTED = { id: "apple-1002", title: "Just Another Diamond Day", artist: "Vashti Bunyan" };

async function open(page: Page, record: { id: string; title: string } = PUNISHER) {
  let n = 0;
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: `/sfx/recap-bed.mp3?n=${n++}` } }));
  await page.goto(`/release/${record.id}`);
  await expect(page.getByRole("heading", { level: 1, name: record.title })).toBeVisible();
}

for (const { name, viewport } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("a station plays on from a record, says why, and learns from what is skipped", async ({ page }) => {
      const asked: { played: { title: string; how: string }[]; coming: unknown[] }[] = [];
      await page.route("**/api/station", (r) => {
        asked.push(r.request().postDataJSON());
        const from = (asked.length - 1) * 4 + 1;
        return r.fulfill({ json: { by: "model", songs: [0, 1, 2, 3].map((i) => song(from + i)) } });
      });
      await open(page);
      await page.getByRole("button", { name: "Start a station from Punisher" }).click();
      await expect(page.getByRole("button", { name: "Start the station from Punisher again" })).toBeVisible();
      const next = page.getByRole("button", { name: /^Next/ }).first();
      await expect(next).not.toHaveAttribute("aria-disabled", "true");
      await next.click();
      await expect(page.getByRole("button", { name: /^Song 1 by Band 1/ })).toBeVisible();
      await expect(page.getByText(/because of number 1$/i).first()).toBeVisible();
      // Two that nobody wanted: the other two never come up.
      await next.click();
      await expect(page.getByRole("button", { name: /^Song 2 by Band 2/ })).toBeVisible();
      await next.click();
      await expect.poll(() => asked.at(-1)).toMatchObject({ coming: [], played: [{ title: "Song 1", how: "skipped" }, { title: "Song 2", how: "skipped" }, { title: "Song 3" }] });
      await expect(page.getByRole("button", { name: /^Song 3 by Band 3/ })).toBeVisible();
      await page.getByRole("button", { name: /^Song 3 by Band 3/ }).click();
      await expect(page.getByText("A station from Punisher")).toBeVisible();
      // The phone's full screen has a key for the list; the desk's menu names the next one.
      if (viewport.width < 768) {
        await page.getByRole("dialog", { name: /^Now playing/ }).getByRole("button", { name: "Up next" }).click();
        // By its row: the lettering on a drawn sleeve this small is there and not shown.
        await expect(page.getByRole("group", { name: "Up next" }).getByRole("button", { name: /^Play Song [5-9] by Band [5-9] now$/ }).first()).toBeVisible();
      } else await expect(page.getByText(/^Up next: Song [5-9]/)).toBeVisible();
    });

    test("a sleeve turns over", async ({ page }) => {
      const notes = { knows: "record", paragraphs: ["Quiet, and not calm. Best with the window open and nobody else in."], listen: [{ song: "Garden Song", line: "The guitar has been left out in the rain." }], next: [], from: ["its track list"], by: "A model" };
      await page.route("**/api/liner?*", (r) => r.fulfill({ contentType: "application/x-ndjson", body: [{ t: "step", text: "Writing" }, { t: "notes", notes }, { t: "end", how: "done" }].map((e) => JSON.stringify(e)).join("\n") + "\n" }));
      await open(page, UNPRINTED);
      await page.getByRole("button", { name: "Turn it over and read the back" }).click();
      const back = page.getByRole("article", { name: `Liner notes for ${UNPRINTED.title}` });
      await expect(back.getByText("Quiet, and not calm.")).toBeVisible();
      await back.getByRole("button", { name: /^Play Garden Song/ }).click();
      await expect(page.getByRole("button", { name: `Garden Song by ${UNPRINTED.artist}` })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });

    test("one already printed is there to read, and nobody is asked for it", async ({ page }) => {
      let asked = 0;
      await page.route("**/api/liner?*", (r) => (asked++, r.abort()));
      await open(page);
      const back = page.getByRole("article", { name: "Liner notes for Punisher" });
      await expect(back.getByText(pageOf(PUNISHER).paragraphs[0].slice(0, 60))).toBeVisible();
      await expect(page.getByRole("button", { name: "Turn it over and read the back" })).toHaveCount(0);
      expect(asked).toBe(0);
    });
  });
}
