import { test, expect } from "@playwright/test";

/** What a song was built from (/samples). Everything here is in Pulsar's own catalogue, so nobody has to answer. */
const song = "/samples?artist=Daft%20Punk&title=Harder%2C%20Better%2C%20Faster%2C%20Stronger";
const path = (url: string) => url.replace(/^https?:\/\/[^/]+/, "");

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  // Never comes: what is known already has to do.
  await page.route("**/api/samples?*", () => {});
  await page.route("**/api/songs?*", (r) => r.fulfill({ json: { songs: [] } }));
});

test("a breakdown has an address: it can be reloaded, gone back from and closed", async ({ page }) => {
  await page.goto("/samples");
  await page.getByRole("searchbox", { name: "Search a song or artist" }).fill("harder beter");
  await page.locator("main").getByRole("button", { name: /Harder, Better, Faster, Stronger/ }).click();
  const breakdown = page.getByRole("dialog", { name: /^Sample breakdown/ });
  await expect(breakdown).toContainText("Cola Bottle Baby");
  await expect.poll(() => path(page.url())).toBe(song);

  await page.reload();
  await expect(breakdown).toContainText("Cola Bottle Baby");
  await page.goBack();
  await expect(breakdown).toBeHidden();
  expect(path(page.url())).toBe("/samples");
});

test("come in by a link, closing it leaves the page, and nothing still on its way", async ({ page }) => {
  await page.goto(song);
  const breakdown = page.getByRole("dialog", { name: /^Sample breakdown/ });
  await expect(breakdown).toContainText("Cola Bottle Baby");
  await breakdown.getByRole("button", { name: "Close" }).click();
  await expect(breakdown).toBeHidden();
  await expect.poll(() => path(page.url())).toBe("/samples");
  await expect(page.getByText(/^Looking up/)).toHaveCount(0);
});

test("one song at a time: the video, or Pulsar's own player, whichever was asked for last", async ({ page }) => {
  await page.route("**/api/ytvideo?*", (r) => r.fulfill({ json: { videoId: "aaaaaaaaaaa", reason: "ok" } }));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
  // YouTube's player can't be had, so it is a plain frame: there is one while it plays, and none when it doesn't.
  await page.route("https://www.youtube.com/**", (r) => (r.request().resourceType() === "document" ? r.fulfill({ contentType: "text/html", body: "<body>video" }) : r.abort()));
  await page.goto(song);
  const breakdown = page.getByRole("dialog", { name: /^Sample breakdown/ });
  const hear = breakdown.getByRole("button", { name: /^Play preview of/ }).first();
  const name = (await hear.getAttribute("aria-label"))!.replace("Play preview of ", "");
  const sounding = breakdown.getByRole("button", { name: `Pause ${name}`, exact: true }).first();
  await hear.click();
  await expect(sounding).toBeVisible();
  const watch = breakdown.getByRole("button", { name: "Watch the full tracks" }).first();
  await watch.click();
  const still = breakdown.getByRole("button", { name: /on YouTube$/ }).first();
  await still.click();
  const video = breakdown.locator("iframe");
  await expect(video).toHaveCount(1);
  await expect(sounding).toHaveCount(0);
  await breakdown.getByRole("button", { name: `Play preview of ${name}`, exact: true }).first().click();
  await expect(video).toHaveCount(0);
  // Put away while it plays, and brought back: the picture to press, not an empty box.
  await still.click();
  await expect(video).toHaveCount(1);
  await watch.click();
  await watch.click();
  await expect(still).toBeVisible();
});
