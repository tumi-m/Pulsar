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
