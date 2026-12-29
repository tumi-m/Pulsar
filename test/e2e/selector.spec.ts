import { expect, test, type Page } from "@playwright/test";

/** The Selector, with a scripted answer behind it: on any page, on a phone and on a desk. */
const SIZES = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

const release = (id: string, artist: string, title: string) => ({
  id, artist, title, type: "single", artwork_url: null, release_date: "1994-01-01", genre: "Trip-Hop", tags: [], mood: null,
  spotify: null, apple_music: null, tidal: null, soundcloud: null, youtube_music: null, boomplay: null, created_at: "2020-01-01T00:00:00Z", curator_note: null,
});
const ROADS = { release: release("e2e-roads", "Portishead", "Roads"), why: "Strings like a wet road" };
const AIR = { release: release("e2e-air", "Air", "La femme d'argent"), why: "Bass on its back" };

async function setUp(page: Page, events: object[], can: object = { on: true, name: "DeepSeek V4.1 Flash", picture: true, deep: true }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const asked: any[] = [];
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
  await page.route("**/api/dig", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: can });
    asked.push(r.request().postDataJSON());
    return r.fulfill({ contentType: "application/x-ndjson", body: events.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });
  return asked;
}
const selector = (page: Page) => page.getByRole("dialog", { name: /selector/i });
const callFor = (page: Page, detail?: object) => page.evaluate((d) => void window.dispatchEvent(new CustomEvent(d ? "pulsar-ai-ask" : "pulsar-ai-activate", { detail: d })), detail);

for (const { name, viewport } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("makes a tape where you are, and takes it back", async ({ page }) => {
      const asked = await setUp(page, [
        { t: "text", d: "Two songs for the top deck." },
        { t: "do", act: { kind: "crate", name: "Last bus home", records: [ROADS, AIR] } },
        { t: "records", records: [ROADS, AIR], next: ["Slower"] },
        { t: "end", how: "answered", lookups: 0 },
      ]);
      await page.goto("/mixtapes");
      await page.waitForLoadState("networkidle");
      await callFor(page);
      const box = selector(page).getByRole("textbox");
      await box.fill("a tape for the last bus");
      await box.press("Enter");
      const tape = selector(page).getByRole("region", { name: "Last bus home" });
      await expect(tape.getByText("2 records, kept in your crates")).toBeVisible();
      await expect(selector(page).getByText("Strings like a wet road")).toBeVisible();
      const crates = () => page.evaluate(() => JSON.stringify(Object.values({ ...localStorage })).includes("Last bus home"));
      expect(await crates()).toBe(true);
      await tape.getByRole("button", { name: "Undo" }).click();
      await expect(tape).toHaveCount(0);
      expect(await crates()).toBe(false);
      expect(new URL(page.url()).pathname).toBe("/mixtapes");
      // What was shown goes with the next question.
      await selector(page).getByRole("button", { name: "Slower" }).click();
      await expect.poll(() => asked.length).toBe(2);
      expect(asked[1].messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user"]);
      expect(asked[1].messages[1].records[0]).toMatchObject({ artist: "Portishead", title: "Roads" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    });

    test("an answer that was cut off can be asked for again, and what was said is there after a reload", async ({ page }) => {
      const half: object[] = [{ t: "text", d: "It starts with rain and" }];
      const asked = await setUp(page, half);
      await page.goto("/mixtapes");
      await page.waitForLoadState("networkidle");
      await callFor(page);
      const box = selector(page).getByRole("textbox");
      await box.fill("something wet");
      await box.press("Enter");
      await expect(selector(page).getByText("It was cut off there.")).toBeVisible();
      half.splice(0, 1, { t: "text", d: "It starts with rain and ends indoors." }, { t: "records", records: [ROADS] }, { t: "end", how: "answered", lookups: 0 });
      await selector(page).getByRole("button", { name: "Try again" }).click();
      await expect(selector(page).getByText("ends indoors.")).toBeVisible();
      await expect(selector(page).getByRole("article")).toHaveCount(1);
      await expect(selector(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
      expect(asked).toHaveLength(2);
      await page.reload();
      await page.waitForLoadState("networkidle");
      await callFor(page);
      await expect(selector(page).getByText("ends indoors.")).toBeVisible();
      await expect(selector(page).getByText("Strings like a wet road")).toBeVisible();
      await selector(page).getByRole("button", { name: "Start the conversation over" }).click();
      await page.reload();
      await page.waitForLoadState("networkidle");
      await callFor(page);
      await expect(selector(page).getByText("ends indoors.")).toHaveCount(0);
    });

    test("is told which record it is being asked about", async ({ page }) => {
      const asked = await setUp(page, [{ t: "text", d: "Bristol, 1994." }, { t: "end", how: "answered" }]);
      await page.goto("/mixtapes");
      await page.waitForLoadState("networkidle");
      await callFor(page, { about: ROADS.release, facts: ["Recorded in Bristol."] });
      await selector(page).getByRole("button", { name: "What’s the story of this record?" }).click();
      await expect(selector(page).getByText("Bristol, 1994.")).toBeVisible();
      expect(asked[0].about).toMatchObject({ title: "Roads", facts: ["Recorded in Bristol."] });
      await selector(page).getByRole("button", { name: "Stop asking about Roads" }).click();
      const box = selector(page).getByRole("textbox");
      await box.fill("and now?");
      await box.press("Enter");
      await expect.poll(() => asked.length).toBe(2);
      expect(asked[1].about).toBeUndefined();
    });

    test("looks at a picture, made small before it is sent", async ({ page }) => {
      const asked = await setUp(page, [{ t: "text", d: "Low sun." }, { t: "records", records: [AIR] }, { t: "end", how: "answered" }]);
      await page.goto("/mixtapes");
      await page.waitForLoadState("networkidle");
      await callFor(page);
      await selector(page).locator('input[type="file"]').first().setInputFiles("public/room/poster.jpg").catch(() => selector(page).locator('input[type="file"]').first().setInputFiles("public/icon-512.png"));
      await selector(page).getByRole("button", { name: "Send" }).click();
      await expect(selector(page).getByText("Low sun.")).toBeVisible();
      expect(asked[0].picture).toMatch(/^(\/9j\/|iVBORw0KGgo|UklGR)/);
      expect(asked[0].picture.length).toBeLessThan(2_000_000);
    });

    test("answers by keyword when there is nobody to ask", async ({ page }) => {
      await setUp(page, [{ t: "end", how: "off" }], { on: false });
      await page.goto("/mixtapes");
      await page.waitForLoadState("networkidle");
      await callFor(page);
      const box = selector(page).getByRole("textbox");
      await box.fill("melancholic jazz");
      await box.press("Enter");
      await expect(selector(page).getByText("Going by melancholic and jazz, here’s what’s on the shelf.")).toBeVisible();
      await expect(selector(page).getByRole("button", { name: /^Play / }).first()).toBeVisible();
    });
  });
}
