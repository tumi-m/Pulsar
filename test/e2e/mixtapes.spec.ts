import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
});

test("the home page's shelf leads to a tape, and the tape leads to the next", async ({ page }) => {
  await page.goto("/");
  const shelf = page.getByRole("region", { name: "Mixtapes" });
  await expect(shelf.getByRole("link")).toHaveCount(13);
  await shelf.getByRole("link", { name: /^Cassette weather/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Cassette weather" })).toBeVisible();
  await page.getByRole("link", { name: /^Next tape/ }).click();
  // Four seconds with a browser eight times slower. Longer than this and the press was lost.
  await expect(page.getByRole("heading", { level: 1, name: "Tokyo after rain" })).toBeVisible({ timeout: 15_000 });
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 700 }]) {
  test(`a tape plays in order, is kept once and can be exported (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/mixtapes/roller-rink");
    await expect(page.locator(".song")).toHaveCount(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

    await page.getByRole("button", { name: "Play Roller rink" }).click();
    const bar = page.getByRole("region", { name: "Player" });
    // A press before the page is live is kept for six seconds (lib/early.ts), and on a busy machine it needs five.
    await expect(bar).toContainText("Got to Be Real", { timeout: 9000 });
    await bar.getByRole("button", { name: "Next track" }).click();
    await expect(bar).toContainText("A Night to Remember");
    await expect(page.locator(".song[data-on]")).toContainText("A Night to Remember");

    await page.getByRole("button", { name: "Keep this tape as a crate" }).click();
    await expect(page.getByRole("button", { name: "In your crates. Open them" })).toBeVisible();
    const crates = await page.evaluate(() => JSON.parse(localStorage.getItem("pulsar_crates_v2") ?? "[]") as { name: string; releases: unknown[] }[]);
    expect(crates.filter((c) => c.name === "Roller rink").map((c) => c.releases.length)).toEqual([12]);

    await page.getByRole("button", { name: "Export", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Export Roller rink" });
    const [file] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("button", { name: /Save as CSV/ }).click()]);
    const csv = await (await import("node:fs/promises")).readFile((await file.path())!, "utf8");
    expect(csv.trim().split("\n")).toHaveLength(13);
    expect(csv).toContain("Got to Be Real");
  });
}

for (const viewport of [{ width: 740, height: 360 }, { width: 768, height: 1024 }, { width: 820, height: 1180 }, { width: 1024, height: 768 }]) {
  test(`a tape's keys are one row, beside the tape (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/mixtapes/roller-rink");
    const play = (await page.getByRole("button", { name: "Play Roller rink" }).boundingBox())!;
    const share = (await page.getByRole("button", { name: "Share this tape" }).boundingBox())!;
    const tape = (await page.locator(".tape-stage").boundingBox())!;
    expect(share.y).toBe(play.y);
    expect(share.width).toBe(48);
    expect(tape.x + tape.width).toBeLessThan(play.x);
    expect(play.y + play.height).toBeLessThan(viewport.height);
  });
}
