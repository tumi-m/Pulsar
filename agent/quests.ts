#!/usr/bin/env tsx
/**
 * Pulsar — Daily Quest Job
 *
 * Writes the daily quest for today and tomorrow (UTC) into Supabase
 * `daily_quests`, so /api/quests/daily finds it stored instead of keeping a
 * listener waiting while the quest master researches one. Tomorrow's is
 * written a day early on purpose: the first request after midnight then
 * never has to generate.
 *
 * Run:        npm run quests:daily
 * Scheduled:  GitHub Actions, after the ingest (see .github/workflows/daily-agent.yml)
 *
 * Needs Supabase (service-role key) and a model (OLLAMA_*, lib/ai/config.ts).
 * Missing either is a clean, successful skip: without Supabase there is
 * nowhere to write, and without a model the route serves the deterministic
 * template daily, which needs no storing. So is a project that hasn't had
 * migration 0005 applied yet: the table is checked before the model is paid
 * to write anything, and the site serves quests without it. A day that
 * already has a quest is left alone.
 */

import { aiConfig, aiConfigured } from "../lib/ai/config";
import { generateQuest } from "../lib/quests/agent";
import { dailyStoreWritable, lookupDailyQuest, readDailyQuest, writeDailyQuest } from "../lib/quests/daily-store";
import { config } from "./env";

config();

/** For each day's quest. The two together fit the workflow's own limit. */
const DEEP_BUDGET_MS = 210_000;

export type DayOutcome = "exists" | "written" | "not-stored" | "write-failed";

export interface DailyQuestJobResult {
  skipped: boolean;
  reason?: "no-supabase-config" | "no-model" | "no-table";
  days: { day: string; outcome: DayOutcome; path?: string; title?: string }[];
}

/** Tomorrow first: it is the one nobody has had a chance to generate yet. */
export function questDays(now: Date): string[] {
  const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  return [day(1), day(0)];
}

export async function runDailyQuests(now: Date = new Date()): Promise<DailyQuestJobResult> {
  console.log(`\n${"─".repeat(56)}`);
  console.log(`🎯 PULSAR — Daily Quests`);
  console.log(`   Started: ${now.toISOString()}`);
  console.log(`${"─".repeat(56)}\n`);

  if (!dailyStoreWritable()) {
    console.log(
      "ℹ️  Supabase not configured — skipping daily quests. /api/quests/daily\n" +
        "   still serves a quest: generated per instance, or the template.\n"
    );
    return { skipped: true, reason: "no-supabase-config", days: [] };
  }
  const cfg = aiConfig();
  if (!aiConfigured(cfg)) {
    console.log(
      "ℹ️  No model configured (OLLAMA_BASE_URL / OLLAMA_API_KEY) — skipping daily\n" +
        "   quests. The route serves the deterministic template daily, which every\n" +
        "   instance builds identically, so there is nothing to store.\n"
    );
    return { skipped: true, reason: "no-model", days: [] };
  }
  console.log(`   Model: ${cfg.model}\n`);

  const days: DailyQuestJobResult["days"] = [];
  for (const day of questDays(now)) {
    const { quest: existing, status } = await lookupDailyQuest(day, { admin: true });
    if (status === "missing-table") {
      // Every write would fail, so don't pay the model for quests that can't
      // be kept. Not a failure: the site serves quests without the table, and
      // a repo that merged this before applying the migration shouldn't get
      // a failed run (and an email) every night until someone does.
      console.log(
        "ℹ️  The daily_quests table doesn't exist yet — skipping daily quests.\n" +
          "   Apply supabase/migrations/0005_quests.sql to have them written ahead.\n"
      );
      // Shown on the run's summary in GitHub Actions, without failing it.
      if (process.env.GITHUB_ACTIONS === "true") {
        console.log("::warning title=Daily quests skipped::daily_quests table not found — apply supabase/migrations/0005_quests.sql");
      }
      return { skipped: true, reason: "no-table", days };
    }
    if (existing) {
      console.log(`${day}: already stored — "${existing.title}" (${existing.source}). Left alone.`);
      days.push({ day, outcome: "exists", title: existing.title });
      continue;
    }

    const started = Date.now();
    const { quest, path, diagnostics } = await generateQuest({
      kind: "daily",
      day,
      // The same stamp the route gives a daily it builds itself; the id
      // comes from the content (dailyQuestId), as the route's does.
      now: new Date(`${day}T00:00:00.000Z`),
      // Nobody is waiting: the model may think it through.
      deep: true,
      budgetMs: DEEP_BUDGET_MS,
    });
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`${day}: "${quest.title}" — ${quest.steps.length} steps via ${path} in ${secs}s`);
    console.log(
      `   status=${diagnostics.status ?? "-"} rounds=${diagnostics.rounds ?? "-"} toolCalls=${diagnostics.toolCalls ?? "-"} maxParallel=${diagnostics.maxParallel ?? "-"}`
    );
    for (const e of diagnostics.errors ?? []) console.log(`   · ${e}`);

    if (path === "template") {
      // The model didn't come through. Storing the template would stop a
      // later run (or the route) from writing a real quest for the day.
      console.log(`   Not stored: the route builds this same template itself.`);
      days.push({ day, outcome: "not-stored", path, title: quest.title });
      continue;
    }

    const wrote = await writeDailyQuest(quest);
    const stored = wrote ? await readDailyQuest(day, { admin: true }) : null;
    if (stored) {
      const same = stored.id === quest.id;
      console.log(same ? "   Stored." : `   Another writer got there first: "${stored.title}" is the day's quest.`);
      days.push({ day, outcome: "written", path, title: stored.title });
    } else {
      console.error(`   ✗ Could not store the quest for ${day}.`);
      days.push({ day, outcome: "write-failed", path, title: quest.title });
    }
  }
  console.log(`\n${"─".repeat(56)}\n`);
  return { skipped: false, days };
}

// CLI entry — only when run directly. A skip (a missing table included), or
// a day left alone, is a success. A quest the model wrote that could not be
// stored though the table is there is a misconfiguration — almost always the
// wrong key — and fails loudly rather than hiding behind a green tick.
if (process.argv[1] && /quests\.ts$/.test(process.argv[1])) {
  runDailyQuests()
    .then((r) => {
      if (r.days.some((d) => d.outcome === "write-failed")) {
        console.error(
          `\n✗ A daily quest was written but could not be stored.\n` +
            `  Check that:\n` +
            `   • SUPABASE_SERVICE_ROLE_KEY is the service-role (secret) key —\n` +
            `     only the service role may write daily_quests\n` +
            `   • NEXT_PUBLIC_SUPABASE_URL is the bare project origin\n`
        );
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error("Daily quests fatal error:", err);
      process.exit(1);
    });
}
