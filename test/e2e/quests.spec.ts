import { test, expect, type Page } from "@playwright/test";

/** Quests: today's arrives, gets done in the app itself, and ends up on the shelf. */
const SIZES = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

const release = {
  id: "quest-dummy",
  artist: "Portishead",
  title: "Dummy",
  type: "album",
  artwork_url: "",
  release_date: "1994-08-22",
  genre: "trip-hop",
  tags: [],
  mood: null,
  spotify: null,
  apple_music: null,
  tidal: null,
  soundcloud: null,
  youtube_music: null,
  boomplay: null,
  created_at: "1994-08-22T00:00:00Z",
  curator_note: null,
};
const day = new Date().toISOString().slice(0, 10);
const daily = {
  version: 1,
  id: `daily-${day}-e2e`,
  kind: "daily",
  source: "ai",
  title: "Bristol after dark",
  blurb: "One record, kept two ways.",
  badge: { name: "Night Bus", accent: "sony" },
  createdAt: `${day}T00:00:00Z`,
  day,
  steps: [
    { id: "s1", kind: "crate", label: "Crate Dummy", release },
    { id: "s2", kind: "favorite", label: "Love Dummy", release },
  ],
};

async function start(page: Page, path = "/", steps: unknown[] = daily.steps) {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/quests/daily", (r) => r.fulfill({ json: { quest: { ...daily, steps } } }));
  await page.goto(path);
  await page.getByRole("button", { name: /^Quest: Bristol after dark, 0 of/ }).click();
  const panel = page.getByRole("dialog", { name: "Quests" });
  await expect(panel.getByRole("article", { name: "Bristol after dark" })).toBeVisible();
  return panel;
}

for (const { name, viewport } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("the daily quest is done from the album sheet and shelved", async ({ page }) => {
      const panel = await start(page);

      await panel.getByRole("button", { name: "Open: Crate Dummy" }).click();
      await expect(panel).toBeHidden();
      const album = page.getByRole("dialog", { name: /^Dummy/ });
      await album.getByRole("button", { name: "Add to a crate" }).click();
      const picker = page.getByRole("dialog", { name: "Add Dummy to a crate" });
      await picker.getByRole("button").nth(1).click();
      await expect(page.getByRole("button", { name: /^1\/2: Crate Dummy/ })).toBeVisible();
      if (await picker.isVisible()) await page.keyboard.press("Escape");
      await expect(picker).toBeHidden();

      await album.getByRole("button", { name: "Add to favorites" }).click();
      const strip = page.getByRole("button", { name: /^Quest complete: Bristol after dark/ });
      await strip.click();

      await expect(panel.getByText("Quest complete")).toBeVisible();
      await panel.getByRole("button", { name: "Put it on the shelf" }).click();
      await expect(panel.getByTitle("Night Bus: Bristol after dark")).toBeVisible();
      await expect(panel.getByText("1 quest finished")).toBeVisible();

      // Still there after a reload, and today's quest doesn't come back.
      await page.reload();
      await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pulsar_quests_v1") ?? "{}")))
        .toMatchObject({ active: [], badges: [{ questId: daily.id }] });
    });

    test("a quest dug up comes in where it can be seen", async ({ page }) => {
      await page.route("**/api/quests/generate", (r) => r.fulfill({ json: { quest: { ...daily, id: "personal-e2e", kind: "personal", title: "A week of rain", day: undefined } } }));
      const panel = await start(page);
      const dig = panel.getByRole("button", { name: "Dig up a quest" });
      await dig.scrollIntoViewIfNeeded();
      await dig.click();
      await expect(panel.getByRole("article", { name: "A week of rain" }).getByText("A week of rain", { exact: true })).toBeInViewport({ ratio: 1 });
    });

    test("from another page, a step opens its record over the home page", async ({ page }) => {
      const panel = await start(page, "/samples");
      await panel.getByRole("button", { name: "Open: Crate Dummy" }).click();
      await page.waitForURL((u) => u.pathname === "/");
      const album = page.getByRole("dialog", { name: /^Dummy/ });
      await expect(album.getByRole("button", { name: "Add to a crate" })).toBeVisible();
      await expect(album.getByRole("button", { name: "Add to favorites" })).toBeVisible();
    });

    test("from another page, a step to find records opens the Selector there, with the question asked", async ({ page }) => {
      const panel = await start(page, "/samples", [
        { id: "s1", kind: "crate_matching", label: "Crate two house records", filter: { genre: "house" }, count: 2 },
      ]);
      await panel.getByRole("button", { name: "Find some: Crate two house records" }).click();
      const selector = page.getByRole("dialog", { name: /selector/i });
      await expect(selector.getByText("house records", { exact: true }).first()).toBeVisible();
      expect(new URL(page.url()).pathname).toBe("/samples");
    });
  });
}
