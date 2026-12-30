/**
 * Whether a night's work was done. A job that did nothing used to end green:
 * nobody reads the log of a green one, and the archive stood still for weeks
 * under a row of ticks.
 *
 * Each gives what is wrong in a line, or null. Having nothing to do, or not
 * being set up at all, is not wrong.
 */
import type { DailyQuestJobResult } from "./quests";
import type { IngestResult } from "./ingest";
import type { NotesResult } from "./notes";

export type Env = Record<string, string | undefined>;
const has = (env: Env, name: string) => Boolean(env[name]?.trim());

/** One half of the archive's settings is somebody who meant to have both. */
export function setUp(env: Env): string | null {
  const [url, key] = [has(env, "NEXT_PUBLIC_SUPABASE_URL"), has(env, "SUPABASE_SERVICE_ROLE_KEY")];
  return url === key ? null : `${url ? "SUPABASE_SERVICE_ROLE_KEY" : "NEXT_PUBLIC_SUPABASE_URL"} isn't set, and the other one is: nothing can be saved`;
}

/** More than this part of a night's records not saved is more than bad luck. */
const MOST_LOST = 0.25;

export function ingestVerdict(r: IngestResult, env: Env): string | null {
  if (r.skipped) return setUp(env);
  if (!r.found) return "no releases were found anywhere, on a day when there are always some: the lists wouldn't answer, or have changed";
  if (!r.saved)
    return (
      `found ${r.found} releases and saved none of them. Check that NEXT_PUBLIC_SUPABASE_URL is the bare address of the project ` +
      `(https://<project>.supabase.co, and not .../rest/v1/), that SUPABASE_SERVICE_ROLE_KEY is the secret one, and that all of supabase/schema.sql has been run`
    );
  return r.failed > r.found * MOST_LOST ? `${r.failed} of ${r.found} releases couldn't be saved` : null;
}

export function questsVerdict(r: DailyQuestJobResult, env: Env): string | null {
  // The table isn't there: that is said on the run's page, and everybody still gets a quest.
  if (r.skipped) return r.reason === "no-supabase-config" ? setUp(env) : null;
  if (r.days.some((d) => d.outcome === "write-failed")) return "a daily quest was written and couldn't be stored: is SUPABASE_SERVICE_ROLE_KEY the secret one?";
  // One is a bad night, and the next one tries again. Neither is no model.
  return r.days.length > 0 && r.days.every((d) => d.outcome === "not-stored") ? "the model wrote no quest for either day" : null;
}

/** `r`: null when there was no archive to write about. */
export function notesVerdict(r: NotesResult | null, env: Env): string | null {
  if (!r) return setUp(env);
  if (r.written || !r.waiting) return null;
  // Nobody was asked to write: with no key and no address it tries a model on this very machine.
  const model = has(env, "OLLAMA_API_KEY") || has(env, "OLLAMA_BASE_URL");
  if (r.stopped === "no-model") return model ? "the model wouldn't answer, and nothing was written" : null;
  if (r.stopped === "no-answers") return "the catalogues and the encyclopedia wouldn't answer, and nothing was written";
  // What is left of the plan is for the people on the site, and that is as it should be.
  if (r.stopped === "plan") return null;
  return r.missed === r.waiting || r.stopped === "failing" ? `${r.missed} notes were tried and none was written` : null;
}

/** Say it where it is seen, and end as it went. */
export function finish(job: string, wrong: string | null): never {
  if (wrong) {
    console.error(`\n✗ ${job}: ${wrong}.`);
    if (process.env.GITHUB_ACTIONS === "true") console.log(`::error title=${job}::${wrong}`);
  }
  process.exit(wrong ? 1 : 0);
}
