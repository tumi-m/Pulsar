import { test, expect } from "@playwright/test";

/** The crate panel, on a phone (the key in the search dock) and a desktop (the key in the navbar). */
const SIZES = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

const crateKey = /^(your|open) crate/i;

for (const { name, viewport } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("an empty crate opens and offers records to start with", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("pulsar_quiz_skipped", "1"));
      await page.goto("/");
      await page.getByRole("button", { name: crateKey }).filter({ visible: true }).first().click();
      const panel = page.getByRole("dialog", { name: "Your crate" });
      await expect(panel).toBeVisible();
      const add = panel.getByRole("button", { name: /^Add .+ to the crate$/ }).first();
      await add.click();
      await expect(panel.getByRole("button", { name: "Export 1 to a playlist" })).toBeVisible();
    });

    test("a record saved without artwork is listed, not a crash", async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem("pulsar_quiz_skipped", "1");
        localStorage.setItem(
          "pulsar_crates_v2",
          JSON.stringify([
            { id: "default", name: "Old crate", releases: [{ id: "old-1", artist: "Enya", title: "Boadicea", type: "single" }] },
          ])
        );
      });
      await page.goto("/");
      await page.getByRole("button", { name: crateKey }).filter({ visible: true }).first().click();
      const panel = page.getByRole("dialog", { name: "Your crate" });
      // By its row: the sleeve printed for it says its name too, and some say it five times.
      await expect(panel.getByRole("button", { name: "Boadicea Enya" })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Export 1 to a playlist" })).toBeVisible();
    });

    test("a crate can be put in another order, by its grips, by keyboard and in one press", async ({ page }) => {
      await page.addInitScript(() => {
        if (localStorage.getItem("pulsar_crates_v2")) return;
        localStorage.setItem("pulsar_quiz_skipped", "1");
        const r = (id: string, artist: string, title: string, release_date: string) => ({ id, artist, title, type: "album", release_date, tags: [] });
        localStorage.setItem(
          "pulsar_crates_v2",
          JSON.stringify([
            {
              id: "default",
              name: "Sunday",
              releases: [r("a", "Portishead", "Dummy", "1994-08-22"), r("b", "The Beatles", "Abbey Road", "1969-09-26"), r("c", "Air", "Moon Safari", "1998-01-16"), r("d", "Sade", "Love Deluxe", "1992-10-26")],
            },
          ])
        );
      });
      const order = () => page.evaluate(() => (JSON.parse(localStorage.getItem("pulsar_crates_v2")!)[0].releases as { id: string }[]).map((x) => x.id).join(""));
      await page.goto("/");
      await page.getByRole("button", { name: crateKey }).filter({ visible: true }).first().click();
      const panel = page.getByRole("dialog", { name: "Your crate" });
      const more = panel.getByRole("button", { name: "More for Sunday" });
      await more.click();
      // Escape shuts the menu, and not the panel it is in.
      await page.keyboard.press("Escape");
      await expect(panel.getByRole("button", { name: "Rename it" })).toHaveCount(0);
      await expect(panel).toBeVisible();
      await more.click();
      await panel.getByRole("button", { name: "Change the order of Sunday" }).click();

      const grip = panel.getByRole("button", { name: /^Move Dummy/ });
      await grip.scrollIntoViewIfNeeded();
      const from = (await grip.boundingBox())!;
      const to = (await panel.getByRole("button", { name: /^Move Moon Safari/ }).boundingBox())!;
      const x = from.x + from.width / 2;
      await page.mouse.move(x, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, to.y + to.height / 2 + 6, { steps: 14 });
      await page.mouse.up();
      await expect.poll(order).toBe("bcad");

      // The focus stays with the record that is being moved.
      await grip.focus();
      await page.keyboard.press("ArrowDown");
      await expect.poll(order).toBe("bcda");
      await expect(grip).toBeFocused();

      await panel.getByRole("button", { name: "Oldest first" }).click();
      await expect.poll(order).toBe("bdac");
      await page.getByRole("button", { name: "Undo" }).click();
      await expect.poll(order).toBe("bcda");

      await panel.getByRole("button", { name: "Done" }).click();
      await expect(more).toBeFocused();
      await page.reload();
      expect(await order()).toBe("bcda");
    });
  });
}
