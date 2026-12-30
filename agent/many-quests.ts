import { generateQuest, type GenerateQuestResult } from "../lib/quests/agent";

/**
 * `npm run tryout -- quests`: two dozen quests of somebody's own, as the site
 * asks for them, to see how many the model writes itself, and what went wrong
 * with the others. On the site that is only in the server's own log.
 */
const HOW_MANY = 24;
/** As app/api/quests/generate has it. */
const BUDGET_MS = 50_000;

export async function quests(): Promise<void> {
  const by: Record<string, number> = {};
  const took: number[] = [];
  let next = 0;
  const one = async () => {
    while (next < HOW_MANY) {
      const n = ++next;
      const from = Date.now();
      const got: GenerateQuestResult = await generateQuest({ kind: "personal", now: new Date(), id: `p-tryout${n}`, budgetMs: BUDGET_MS });
      took.push(Date.now() - from);
      by[got.path] = (by[got.path] ?? 0) + 1;
      const { status, rounds, toolCalls, errors } = got.diagnostics;
      console.log(`${String(n).padStart(2)}. ${got.path}, ${(took.at(-1)! / 1000).toFixed(1)} s, ${status} after ${rounds} rounds and ${toolCalls} calls: ${got.quest.title}`);
      errors?.forEach((e) => console.log(`      ${e.slice(0, 400)}`));
    }
  };
  // Two at a time, and no more, whoever is asking.
  await Promise.all([one(), one()]);
  took.sort((a, b) => a - b);
  console.log(`\n${Object.entries(by).map(([k, n]) => `${n} by ${k}`).join(", ")}. Half within ${(took[Math.floor(took.length / 2)] / 1000).toFixed(1)} s, the slowest ${(took.at(-1)! / 1000).toFixed(1)} s.`);
}
