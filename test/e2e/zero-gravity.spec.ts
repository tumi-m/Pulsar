import { test, expect, type Page } from "@playwright/test";

/** The crate in 3D (/experience), and the flat one a machine without a graphics chip gets. */
const kept = (n: number) => [
  { id: "sun", name: "Sunday morning", releases: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, artist: `Artist ${i}`, title: `Record ${i}`, type: "album", release_date: `${1990 + i}-01-01`, genre: "Soul", tags: [] })) },
  { id: "late", name: "Late", releases: [{ id: "l0", artist: "Somebody", title: "Midnight", type: "album", tags: [] }] },
];
const boot = async (page: Page, o: { n?: number; live?: boolean; path?: string } = {}) => {
  await page.addInitScript(
    ({ crates, live }) => {
      localStorage.setItem("pulsar_quiz_skipped", "1");
      if (crates) localStorage.setItem("pulsar_crates_v2", JSON.stringify(crates));
      // Few pixels, and drawn whatever draws them: this machine has no chip.
      if (live) localStorage.setItem("pulsar_3d", "low");
    },
    { crates: o.n ? kept(o.n) : null, live: Boolean(o.live) }
  );
  await page.route("**/api/preview?*", (r) => r.fulfill({ json: { previewUrl: "/sfx/recap-bed.mp3" } }));
  await page.goto(o.path ?? "/experience");
};
const title = (page: Page, name: string | RegExp) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 20_000 });

test("without a graphics chip, the crate you asked for can be flipped through", async ({ page }) => {
  await boot(page, { n: 6, path: "/experience?crate=sun" });
  await title(page, "Sunday morning");
  const flip = page.getByRole("slider", { name: "Flip through the crate" });
  await expect(flip).toHaveAttribute("aria-valuemax", "6");
  await flip.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(flip).toHaveAttribute("aria-valuenow", "2");
  await page.waitForTimeout(700);
  // A wheel turns it too: there is nothing else on the page for it to move.
  const box = (await flip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 100);
  await expect(flip).toHaveAttribute("aria-valuenow", "3");
  // At rest: where the sleeves stand is the same twice running.
  const stands = () => page.locator(".flip-sleeve").evaluateAll((all) => all.map((e) => (e as HTMLElement).style.transform).join());
  await expect(async () => {
    const was = await stands();
    await page.waitForTimeout(150);
    expect(await stands()).toBe(was);
  }).toPass();
  // The one in front is the one a press opens.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
  await expect(page.getByRole("dialog", { name: /^Record 2/ })).toBeVisible({ timeout: 15_000 });
});

test("a record opens at home even when home has to be loaded whole", async ({ page }) => {
  // As it does for anybody who has the site open while a new version goes up.
  await page.route(/_rsc=/, (r) => r.abort());
  await boot(page, { n: 6, path: "/experience?crate=sun" });
  const flip = page.getByRole("slider", { name: "Flip through the crate" });
  const box = (await flip.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
  await expect(page.getByRole("dialog", { name: /^Record 0/ })).toBeVisible({ timeout: 15_000 });
});

test("an empty crate is lent some records", async ({ page }) => {
  await boot(page);
  await title(page, "The shop’s crate");
  await expect(page.getByRole("slider", { name: "Flip through the crate" })).toBeVisible();
});

test("the crate panel leads to it, with that crate in it", async ({ page }) => {
  await boot(page, { n: 3, path: "/" });
  await page.getByRole("button", { name: /^(your|open) crate/i }).filter({ visible: true }).first().click();
  await page.getByRole("dialog", { name: "Your crate" }).getByRole("button", { name: "More for Sunday morning" }).click();
  await page.getByRole("dialog", { name: "Your crate" }).getByRole("link", { name: "Dig through Sunday morning in 3D" }).click();
  await expect(page).toHaveURL(/\/experience\?crate=sun/);
  await title(page, "Sunday morning");
});

test.describe("in 3D", () => {
  test.setTimeout(90_000);

  test("the gravity goes off by itself, and on and off by its key", async ({ page }) => {
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(e.message));
    await boot(page, { n: 8, live: true });
    await expect(page.locator(".room-view[data-on]")).toBeVisible({ timeout: 40_000 });
    const on = page.getByRole("button", { name: "Switch gravity on" });
    await expect(on).toBeVisible({ timeout: 20_000 });
    await on.click();
    await expect(page.getByRole("button", { name: "Switch gravity off" })).toBeVisible();
    expect(wrong).toEqual([]);
  });

  test("a keyboard can go through it: each record comes up, plays, and goes back", async ({ page }) => {
    await boot(page, { n: 8, live: true, path: "/experience?crate=sun" });
    await expect(page.locator(".room-view[data-on]")).toBeVisible({ timeout: 40_000 });
    const list = page.getByRole("list", { name: "Records in Sunday morning" });
    await expect(list.getByRole("button")).toHaveCount(8);
    await list.getByRole("button", { name: "Record 2 by Artist 2" }).press("Enter");
    await title(page, "Record 2");
    await page.keyboard.press("ArrowRight");
    await title(page, "Record 3");
    await expect(page.getByText("Artist 3, 1993")).toBeVisible();
    await page.getByRole("button", { name: "Play", exact: true }).first().click();
    await expect(page.getByRole("region", { name: "Player" })).toContainText("Record 3");
    await page.keyboard.press("Escape");
    await title(page, "Sunday morning");
  });

  test("nothing moves by itself for somebody who asked for that", async ({ page }) => {
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(e.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await boot(page, { n: 8, live: true });
    await expect(page.locator(".room-view[data-on]")).toBeVisible({ timeout: 40_000 });
    await expect(page.getByRole("button", { name: "Switch gravity on" })).toBeVisible();
    const see = () => page.locator(".room-view canvas").screenshot();
    await page.waitForTimeout(2500);
    const a = await see();
    await page.waitForTimeout(1500);
    expect((await see()).equals(a)).toBe(true);
    expect(wrong).toEqual([]);
  });
});
