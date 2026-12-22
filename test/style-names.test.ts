import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import tailwind from "tailwindcss";
import { describe, expect, it } from "vitest";
import config from "@/tailwind.config";

/**
 * A style name Tailwind doesn't know makes no rule and no complaint. When the
 * palette was renamed, the messages at the foot of the screen ("Copied",
 * "Saved 12 songs") kept asking for the old cream: they had no background at
 * all, dark words on a dark page, and nothing said so.
 */
const NAME = /(?<![\w/-])(?:bg|fill|ring|rounded|duration|ease|z|shadow|caret|accent)-[a-z](?:[\w-]*\w)?(?:\/(?:\d+|\[[^\]]+\]))?(?![\w(.=:[-])/g;

describe("style names", () => {
  it("all mean something", async () => {
    const files = execFileSync("git", ["ls-files", "app/*.tsx", "components/*.tsx"], { encoding: "utf8" }).trim().split("\n");
    const used = new Map<string, string>();
    for (const f of files) {
      const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, "");
      for (const [name] of code.matchAll(NAME)) if (!used.has(name)) used.set(name, f);
    }
    expect(used.size).toBeGreaterThan(80);
    const raw = [...used.keys()].join(" ");
    const { css } = await postcss([tailwind({ ...config, content: [{ raw }] })]).process("@tailwind utilities", { from: undefined });
    const own = files.length && execFileSync("git", ["ls-files", "app/*.css", "components/*.css"], { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    const made = `${css}\n${own}`.replace(/\\/g, "");
    expect([...used].filter(([name]) => !made.includes(`.${name}`)).map(([name, f]) => `${name} in ${f}`)).toEqual([]);
  }, 30_000);
});
