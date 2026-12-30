import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ingestVerdict, notesVerdict, questsVerdict } from "@/agent/verdict";

/** A night that did nothing used to end green. Nobody reads the log of a green one. */

const ARCHIVE = { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" };
const ALL = { ...ARCHIVE, OLLAMA_API_KEY: "k", OLLAMA_BASE_URL: "https://ollama.com" };
const night = { found: 100, saved: 100, failed: 0, enriched: 0, skipped: false };
const desk = { waiting: 10, written: 0, missed: 0 };

describe("a night's work", () => {
  it("of saving is bad when nothing was found, nothing was saved, or a good part was lost", () => {
    expect(ingestVerdict(night, ALL)).toBeNull();
    expect(ingestVerdict({ ...night, saved: 95, failed: 5 }, ALL)).toBeNull();
    expect(ingestVerdict({ ...night, found: 0, saved: 0 }, ALL)).toMatch(/no releases/);
    expect(ingestVerdict({ ...night, saved: 0, failed: 100 }, ALL)).toMatch(/saved none/);
    expect(ingestVerdict({ ...night, saved: 60, failed: 40 }, ALL)).toMatch(/40 of 100/);
  });

  it("with no archive is nobody's fault, and with half of one is", () => {
    const skipped = { ...night, found: 0, saved: 0, skipped: true };
    expect(ingestVerdict(skipped, {})).toBeNull();
    expect(ingestVerdict(skipped, { NEXT_PUBLIC_SUPABASE_URL: "https://x" })).toMatch(/^SUPABASE_SERVICE_ROLE_KEY isn't set/);
    expect(ingestVerdict(skipped, { SUPABASE_SERVICE_ROLE_KEY: "k", NEXT_PUBLIC_SUPABASE_URL: " " })).toMatch(/^NEXT_PUBLIC_SUPABASE_URL isn't set/);
    expect(notesVerdict(null, {})).toBeNull();
    expect(notesVerdict(null, { SUPABASE_SERVICE_ROLE_KEY: "k" })).toMatch(/isn't set/);
    expect(questsVerdict({ skipped: true, reason: "no-supabase-config", days: [] }, { SUPABASE_SERVICE_ROLE_KEY: "k" })).toMatch(/isn't set/);
  });

  it("of quests is bad when neither could be written, or one couldn't be stored", () => {
    const days = (...outcome: ("exists" | "written" | "not-stored" | "write-failed")[]) => questsVerdict({ skipped: false, days: outcome.map((o, i) => ({ day: `2026-12-3${i}`, outcome: o })) }, ALL);
    expect(days("written", "exists")).toBeNull();
    expect(days("written", "not-stored")).toBeNull();
    expect(days("not-stored", "not-stored")).toMatch(/no quest/);
    expect(days("written", "write-failed")).toMatch(/stored/);
    expect(questsVerdict({ skipped: true, reason: "no-table", days: [] }, ALL)).toBeNull();
  });

  it("of notes is bad when there were some to write, somebody to write them, and none was written", () => {
    expect(notesVerdict({ ...desk, waiting: 0 }, ALL)).toBeNull();
    expect(notesVerdict({ ...desk, written: 4, missed: 6, stopped: "failing" }, ALL)).toBeNull();
    expect(notesVerdict({ ...desk, missed: 6, stopped: "no-model" }, ALL)).toMatch(/model/);
    expect(notesVerdict({ ...desk, missed: 6, stopped: "no-model" }, ARCHIVE)).toBeNull();
    expect(notesVerdict({ ...desk, missed: 6, stopped: "no-answers" }, ALL)).toMatch(/encyclopedia/);
    expect(notesVerdict({ ...desk, missed: 10 }, ALL)).toMatch(/none was written/);
    // The plan is for the people on the site, and old notes that can't be bettered are kept.
    expect(notesVerdict({ ...desk, stopped: "plan" }, ALL)).toBeNull();
    expect(notesVerdict({ ...desk, missed: 2 }, ALL)).toBeNull();
  });

  it.each([
    ["ingest", {}, 0],
    ["ingest", { SUPABASE_SERVICE_ROLE_KEY: "k" }, 1],
    ["notes", { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" }, 1],
    ["quests", { SUPABASE_SERVICE_ROLE_KEY: "k" }, 1],
  ])("ends as it went: %s with %o", (job, env, code) => {
    const none = { NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", OLLAMA_API_KEY: "", OLLAMA_BASE_URL: "", GITHUB_ACTIONS: "true" };
    const out = spawnSync("npx", ["tsx", `agent/${job}.ts`], { encoding: "utf8", env: { ...process.env, ...none, ...env } });
    expect(out.status).toBe(code);
    expect(/^::error title=.*isn't set/m.test(out.stdout)).toBe(code === 1);
  }, 30_000);
});

describe("the nightly workflow", () => {
  const steps = readFileSync(".github/workflows/daily-agent.yml", "utf8").split(/^ {6}- /m);
  it("gives a key to the step that uses it, and to no other", () => {
    const [top, ...rest] = steps;
    expect(top).not.toMatch(/secrets\./);
    for (const step of rest) if (!/run: npm run (ingest|quests:daily|notes|tryout|sleeves|strays|dates)/.test(step)) expect(step.replace(/secrets\.\w+ != ''/g, "")).not.toMatch(/secrets\./);
  });
});
