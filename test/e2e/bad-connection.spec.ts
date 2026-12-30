import { test, expect, type Page } from "@playwright/test";

/** A line that drops, services that hang and services that fail: nothing spins for ever, and nothing takes the page down. */

const SONG = { json: { previewUrl: "/sfx/recap-bed.mp3" } };
const tile = (page: Page) => page.locator('main button[aria-label$=". Open album"]').nth(2);
const player = (page: Page) => page.getByRole("region", { name: "Player" });
const home = async (page: Page) => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.goto("/");
  await expect(tile(page)).toBeVisible();
};

test("losing the connection right after the page loads leaves the page standing, and what was pressed plays when it is back", async ({ page, context }) => {
  // None of the code that follows the page has arrived: the player's meter, its
  // title, the panels. One of those missing used to take the whole site down.
  let gone = false;
  await page.route("**/_next/static/chunks/**", (r) => (gone ? r.abort() : r.continue()));
  await page.route("**/api/preview?*", (r) => (gone ? r.abort() : r.fulfill(SONG)));
  await page.route("**/api/album?*", (r) => (gone ? r.abort() : r.fulfill({ json: { tracks: [{ number: 1, title: "The first one", durationMs: 61_000, previewUrl: null }], releaseDate: null } })));
  await page.addInitScript(() => {
    // Late parts wait for the browser to be idle: it never is, so they are all still to come.
    window.requestIdleCallback = () => 0;
  });
  await home(page);
  gone = true;
  await context.setOffline(true);
  await tile(page).click();
  await expect(player(page)).toContainText("You’re offline");
  await expect(page.getByText("critical error")).toHaveCount(0);
  await expect(tile(page)).toBeVisible();

  // The album's panel is code too, and it was one of the things still to come.
  gone = false;
  await context.setOffline(false);
  await expect(page.getByRole("dialog").getByText("The first one")).toBeVisible({ timeout: 10_000 });
  await expect(player(page).getByRole("button", { name: "Pause" })).toBeVisible({ timeout: 10_000 });
});

test("a preview that never comes can be called off, and asked for again", async ({ page }) => {
  let hung = true;
  await page.route("**/api/preview?*", (r) => (hung ? undefined : r.fulfill(SONG)));
  await home(page);
  await tile(page).click();
  await player(page).getByRole("button", { name: "Cancel" }).click();
  const play = player(page).getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeEnabled();
  await expect(player(page)).not.toContainText("No preview");
  hung = false;
  await play.click();
  await expect(player(page).getByRole("button", { name: "Pause" })).toBeVisible();
});

test("a clip tapped once too often, while it loads, plays when it is tapped again", async ({ page }) => {
  let hung = true;
  await page.route("**/api/preview?*", (r) => (hung ? undefined : r.fulfill(SONG)));
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.goto("/clips");
  const clip = page.locator(".clip:not([inert]) .clip-touch");
  const tap = async () => (await clip.click({ position: { x: 30, y: 300 } }), page.waitForTimeout(600));
  const mark = page.locator(".clip:not([inert]) .clip-play");
  // Being looked at by Playwright counts as a touch, so it may be loading already.
  await expect(async () => {
    if (await mark.count()) await tap();
    await expect(mark).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await tap();
  await expect(mark).toHaveCount(1);
  hung = false;
  await tap();
  await expect(clip).toHaveAttribute("aria-label", /^Pause/);
});

test("a service that is down is not a record with no preview", async ({ page }) => {
  await page.route("**/api/preview?*", (r) => r.fulfill({ status: 502, body: "" }));
  await home(page);
  await tile(page).click();
  await expect(player(page)).toContainText("Didn’t load");
});

test("a track list that didn't load is asked for again", async ({ page }) => {
  let down = true;
  await page.route("**/api/preview?*", (r) => r.fulfill(SONG));
  await page.route("**/api/album?*", (r) =>
    down ? r.fulfill({ status: 500, body: "" }) : r.fulfill({ json: { tracks: [{ number: 1, title: "The first one", durationMs: 61_000, previewUrl: null }], releaseDate: null } })
  );
  await home(page);
  await tile(page).click();
  await expect(page.getByText("The track list didn’t load.")).toBeVisible();
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The first one")).toBeVisible();
});

test("the sample search reaches songs Pulsar doesn't have, and says when nobody answered", async ({ page }) => {
  let down = true;
  await page.route("**/api/songs?*", (r) =>
    down ? r.fulfill({ status: 502, json: {} }) : r.fulfill({ json: { songs: [{ artist: "Nobody Real", title: "Zzyx Road", year: "1999" }] } })
  );
  await page.route("**/api/samples?*", (r) =>
    r.fulfill({ json: { whole: true, samples: [{ role: "samples", title: "Older Song", artist: "Someone", year: "1971", partial: false, timing: null, description: "Samples “Older Song”" }] } })
  );
  await page.goto("/samples");
  const box = page.getByRole("searchbox", { name: "Search a song or artist" });
  await box.fill("zzyx");
  await expect(page.getByText(/The search didn’t answer/)).toBeVisible();
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("button", { name: /Zzyx Road/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Older Song");
});

test("a search the archive didn't answer is not a search with no matches", async ({ page }) => {
  let down = true;
  await page.route("**/api/search?*", (r) => (down ? r.fulfill({ status: 502, json: {} }) : r.fulfill({ json: { releases: [], count: 0 } })));
  // The shops have nothing, and say so at once: the real ones stand in line behind every other test here.
  await page.route("**/api/albums?*", (r) => r.fulfill({ json: { releases: [] } }));
  await home(page);
  await page.getByPlaceholder("Search artists, albums…").fill("zzyx nobody");
  await expect(page.getByText(/Not everybody answered/)).toBeVisible();
  await expect(page.getByText("No matches")).toBeHidden();
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No matches")).toBeVisible();
});
