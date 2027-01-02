import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import postcss, { type AtRule, type Declaration, type Rule } from "postcss";
import tailwind from "tailwindcss";
import { beforeAll, describe, expect, it } from "vitest";
import config from "../tailwind.config";

/**
 * What made Pulsar stutter on a phone was never one slow thing. It was rules
 * that had the browser go over the whole page again at the moments a finger was
 * down: the start of a scroll, a panel opening, a play key. Each looked
 * harmless, and each cost a phone 50 to 250 ms with the archive on the wall.
 * They are easy to write again, so they are looked for here, in the stylesheet
 * as it is sent.
 */

const ROOT = join(__dirname, "..");
const walk = (dir: string, ends: RegExp): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), ends) : ends.test(e.name) ? [join(dir, e.name)] : []));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** Flags on <html> that come and go under a finger. The others change with a setting, or when nobody is looking (data-hidden). */
const BUSY = ["data-scrolling", "data-overlay", "data-scroll-locked", "data-hero-out", "data-under", "data-wall", "data-video-well", "data-bar-menu", "data-covered", "data-catching"];

/** Split at the top level only, so that what is inside :is(…) stays whole. */
function split(s: string, at: RegExp): string[] {
  const out = [""];
  let deep = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") { out[out.length - 1] += s[i] + (s[++i] ?? ""); continue; }
    if ("([".includes(s[i])) deep++;
    if (")]".includes(s[i])) deep--;
    if (!deep && at.test(s[i])) out.push("");
    else out[out.length - 1] += s[i];
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Does this one compound match without naming a class, an id, a tag or an attribute? Then a browser can't tell what it may skip. */
function anything(compound: string): boolean {
  const any = compound.match(/:(?:is|where)\(((?:[^()]|\([^()]*\))*)\)/);
  if (any && split(any[1], /,/).some((c) => anything(split(c, /[\s>~+]/).at(-1)!))) return bare(compound.replace(any[0], ""));
  return any ? false : bare(compound);
}
const bare = (compound: string) => !/[.#[]|^[a-z]/i.test(compound.replace(/:not\([^)]*\)/g, "").replace(/\\./g, "x").replace(/::?[a-z-]+(\([^)]*\))?/gi, "").replace(/\*/g, ""));

let sheet: postcss.Root;
const rules: { selector: string; rule: Rule; media: string }[] = [];

beforeAll(async () => {
  const css = ["app", "components"].flatMap((d) => walk(d, /\.css$/)).map((f) => read(f).replace(/@import[^;]+;/g, "")).join("\n");
  const own = { ...config, content: ["app", "components", "lib"].map((d) => join(ROOT, d, "**/*.{ts,tsx}")) };
  sheet = (await postcss([tailwind(own)]).process(css, { from: undefined })).root as postcss.Root;
  sheet.walkRules((rule) => {
    const up = rule.parent as AtRule | undefined;
    if (up?.type === "atrule" && /keyframes$/.test(up.name)) return;
    for (const selector of split(rule.selector, /,/)) rules.push({ selector, rule, media: up?.type === "atrule" ? up.params : "" });
  });
}, 60_000);

describe("the page isn't gone over again at a touch", () => {
  it("is looking at the real stylesheet", () => {
    expect(rules.length).toBeGreaterThan(1500);
    expect(rules.some((r) => r.selector.startsWith("html[data-overlay]"))).toBe(true);
    for (const yes of ["*", ":not(main)", ":not([hidden])", "::before", ":is(img, *)", ":hover", ":not(.a):not([b] *)"]) expect(anything(yes), yes).toBe(true);
    for (const no of [".a", "img", "#b", "[x]", "a:not(.b)", ":is(main, .sky)", ".md\\:x:hover::after", ":is(.a, .b):not([role=\"dialog\"] *)"]) expect(anything(no), no).toBe(false);
  });

  it("no flag on <html> has a rule for everything under it", () => {
    const bad = rules.filter(({ selector }) => {
      const parts = split(selector, /[\s>~+]/);
      return parts.length > 1 && parts.slice(0, -1).some((p) => BUSY.some((f) => p.replace(/:not\([^)]*\)/g, "").includes(`[${f}`))) && anything(parts.at(-1)!);
    });
    expect(bad.map((r) => r.selector)).toEqual([]);
  });

  it("no rule for whatever comes after something", () => {
    // What space-y-* and divide-y are made of: one flag or one class anywhere and every sibling on the page is asked again.
    const bad = rules.filter(({ selector }) => /[~+]/.test(selector.replace(/\\./g, "").replace(/\([^)]*\)/g, "")) && anything(split(selector, /[\s>~+]/).at(-1)!));
    expect(bad.map((r) => r.selector)).toEqual([]);
  });

  it("nobody reaches for space-y or divide-y, which make no rule here", () => {
    const used = ["app", "components"].flatMap((d) => walk(d, /\.tsx$/)).flatMap((f) => (read(f).match(/["'` ](?:[a-z]+:)?(?:space-[xy]|divide-[xy])(?:-[\w.[\]]+)?(?=["'` ])/g) ?? []).map((c) => `${f}:${c}`));
    expect(used).toEqual([]);
  });

  it("no flag changes a value that is handed down to the whole page", () => {
    const bad: string[] = [];
    for (const { selector, rule } of rules) {
      const last = split(selector, /[\s>~+]/).at(-1)!;
      if (!/^(html|:root|body)\b/.test(last) || !BUSY.some((f) => last.includes(`[${f}`))) continue;
      rule.each((d) => void (d.type === "decl" && d.prop.startsWith("--") && bad.push(`${selector} { ${d.prop} }`)));
    }
    expect(bad).toEqual([]);
  });

  it("no script does either, but for the one YouTube's picture needs", () => {
    const sets = ["app", "components", "lib"].flatMap((d) => walk(d, /\.tsx?$/)).filter((f) => /(documentElement|\bhtml|\broot)\.style\.setProperty/.test(read(f)));
    expect(sets).toEqual(["components/player/VideoPlace.tsx"]);
  });
});

describe("the height of the player reaches what stands on it", () => {
  // --player-h is only known on .on-bar, and --page-foot on .page-foot.
  const classes = (value: RegExp) => {
    const out = new Set<string>();
    for (const { selector, rule } of rules) {
      if (!rule.some((d) => d.type === "decl" && value.test((d as Declaration).value))) continue;
      const last = split(selector, /[\s>~+]/).at(-1)!;
      const name = last.match(/^\.((?:\\.|[\w-])+)/)?.[1];
      if (name && !name.includes("\\") && name !== "on-bar" && name !== "page-foot") out.add(name);
    }
    return [...out];
  };
  const files = ["app", "components", "lib"].flatMap((d) => walk(d, /\.tsx?$/)).map((f) => [f, read(f)] as const);

  it("everything placed by it says so", () => {
    const placed = classes(/var\(--player-h/);
    expect(placed).toEqual(expect.arrayContaining(["search-bar", "toast-stand", "quest-strip", "sheet-foot", "room"]));
    for (const name of placed) {
      const at = files.flatMap(([f, s]) => [...s.matchAll(/(className ?= ?\{?)?(["`])((?:(?!\2)[^\n])*)\2/g)].map((m) => [f, m[1] ? m[3] : m[3].includes(" ") ? m[3] : ""] as const)).filter(([, c]) => !/(^|\s)[A-Z]/.test(c) && c.split(/\s+/).includes(name));
      expect(at.length, name).toBeGreaterThan(0);
      for (const [f, c] of at) expect(c.split(/\s+/), `${f}: ${name}`).toContain("on-bar");
    }
  });

  it("and so does every page that ends above it", () => {
    const at = files.flatMap(([f, s]) => s.split("\n").filter((l) => l.includes("var(--page-foot)")).map((l) => [f, l] as const));
    expect(at.length).toBeGreaterThan(4);
    for (const [f, l] of at) expect(l, f).toMatch(/["` ]page-foot["` ]/);
  });
});

describe("what a phone is spared", () => {
  const coarse = (sel: string) => rules.filter((r) => r.media.includes("pointer: coarse") && !r.media.startsWith("not") && r.selector.includes(sel));

  it("a play key that moves as it fades, which had the rest of the wall drawn again round it", () => {
    const key = coarse(".tile-ctrl-play").map((r) => r.rule.toString()).join();
    expect(key).toMatch(/transform:\s*none/);
    expect(key.match(/transition-property:([^;}]*)/)![1]).not.toContain("transform");
  });

  it("a sheet of grain over every frame: it is painted into the sky and the panels instead", () => {
    expect(coarse(".noise-overlay")[0].rule.toString()).toMatch(/display:\s*none/);
    expect(coarse(".sky::after")[0].rule.toString()).toContain("var(--grain)");
    // A picture, never a filter: the filter was done again for every panel that opened.
    const grain = coarse(":root").map((r) => r.rule.toString()).join();
    expect(grain).toContain('--grain: url("/sky/grain.png")');
    expect(statSync(join(ROOT, "public/sky/grain.png")).size).toBeLessThan(40_000);
    for (const name of [".panel-sky", ".sheet-foot", ".np-full-page"]) {
      expect(rules.filter((r) => r.selector === name).map((r) => r.rule.toString()).join(), name).toContain("var(--grain)");
    }
  });

  it("a shadow worked out again for every turn of the record", () => {
    const filters = rules.filter((r) => /^\.np-full-(disc|turn|sleeve|record)/.test(r.selector) && r.rule.some((d) => d.type === "decl" && ["filter", "mask-image", "-webkit-mask-image"].includes((d as Declaration).prop)));
    expect(filters.map((r) => r.selector)).toEqual([]);
  });
});
