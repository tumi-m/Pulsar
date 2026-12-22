#!/usr/bin/env tsx
/**
 * Pulsar — does the configured model call tools? (npm run ai:probe)
 *
 * The quest master depends on the model calling tools, and is much faster
 * when it calls several in one turn: the parallel tool calling that
 * DeepSeek-V4.1-Flash-1214 added. A model tag without either still "works"
 * (quests fall back to a JSON call, then a template), so the only way to
 * know is to ask. This sends one small task that needs two independent
 * lookups over made-up data. The model can't know the answers, so it has to
 * call both tools, and a parallel-capable one calls them in the same turn.
 *
 * Exit: 0 PASS, 1 FAIL, 2 no model configured. The key is never printed.
 */

import { config as loadEnv } from "../../agent/env";
import { aiConfig, aiConfigured, DEFAULT_MODEL } from "../../lib/ai/config";
import { runToolLoop, type LoopEvent, type ToolSpec } from "../../lib/ai/ollama";

/* Invented on purpose: nothing here is in any model's training data. */
const ORIGINS: Record<string, string> = {
  "velvet static": "Tromsø, Norway",
  "the lantern choir": "Valparaíso, Chile",
};
const YEARS: Record<string, number> = {
  "the lantern choir::salt hymns": 2011,
  "velvet static::low tide radio": 1998,
};

const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 120) : "");
const field = (args: unknown, key: string) =>
  text(typeof args === "object" && args !== null ? (args as Record<string, unknown>)[key] : undefined);

/** Infers T from parse, so run gets a typed value. */
const tool = <T>(spec: ToolSpec<T>): ToolSpec<T> => spec;

export const PROBE_TOOLS = [
  tool({
    name: "lookup_artist_origin",
    description: "Look up where an artist or band is from.",
    parameters: {
      type: "object",
      properties: { artist: { type: "string", description: "Artist or band name" } },
      required: ["artist"],
    },
    parse: (args) => {
      const artist = field(args, "artist");
      return artist ? { ok: true, value: { artist } } : { ok: false, error: "artist is required" };
    },
    run: ({ artist }) => ({ artist, origin: ORIGINS[artist.toLowerCase()] ?? null }),
  }),
  tool({
    name: "lookup_album_year",
    description: "Look up the year an album was released.",
    parameters: {
      type: "object",
      properties: {
        artist: { type: "string", description: "Artist or band name" },
        album: { type: "string", description: "Album title" },
      },
      required: ["artist", "album"],
    },
    parse: (args) => {
      const artist = field(args, "artist");
      const album = field(args, "album");
      return artist && album
        ? { ok: true, value: { artist, album } }
        : { ok: false, error: "artist and album are required" };
    },
    run: ({ artist, album }) => ({
      artist,
      album,
      year: YEARS[`${artist.toLowerCase()}::${album.toLowerCase()}`] ?? null,
    }),
  }),
  tool({
    name: "answer",
    description: "Give your final answer to the user. Call it once, after the lookups.",
    parameters: {
      type: "object",
      properties: { text: { type: "string", description: "The answer, one or two sentences" } },
      required: ["text"],
    },
    terminal: true,
    parse: (args) => {
      const answer = field(args, "text");
      return answer ? { ok: true, value: answer } : { ok: false, error: "text is required" };
    },
    run: (answer) => ({ accepted: true, result: answer }),
  }),
];

const SYSTEM = `You answer questions about bands using the lookup tools. Their data is private: you cannot know it without calling them. When lookups don't depend on each other, call them together in the same turn. Finish by calling the answer tool.`;
const QUESTION = `Where is Velvet Static from, and what year did The Lantern Choir release Salt Hymns?`;

export interface ProbeReport {
  code: 0 | 1 | 2;
  lines: string[];
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export async function probe(): Promise<ProbeReport> {
  const cfg = aiConfig();
  if (!aiConfigured(cfg)) {
    return {
      code: 2,
      lines: [
        cfg.baseUrl
          ? `No model configured: OLLAMA_BASE_URL is ${hostOf(cfg.baseUrl)} but OLLAMA_API_KEY is not set.`
          : "No model configured: OLLAMA_BASE_URL is not set.",
        "Set these in .env.local (or the environment), then run npm run ai:probe again:",
        "  OLLAMA_BASE_URL=https://ollama.com         # or http://localhost:11434 for a local Ollama",
        "  OLLAMA_API_KEY=<your Ollama Cloud key>      # not needed for a local Ollama",
        `  OLLAMA_MODEL=${DEFAULT_MODEL}   # the default when unset`,
      ],
    };
  }

  const lines = [`model      ${cfg.model} @ ${hostOf(cfg.baseUrl)}`];
  const events: LoopEvent[] = [];
  const t0 = Date.now();
  const out = await runToolLoop({
    system: SYSTEM,
    messages: [{ role: "user", content: QUESTION }],
    tools: PROBE_TOOLS,
    maxRounds: 4,
    temperature: 0,
    requestTimeoutMs: 45_000,
    deadlineMs: 120_000,
    onEvent: (e) => events.push(e),
  });
  const ms = Date.now() - t0;

  for (const e of events) {
    if (e.type === "round") lines.push(`  round ${e.round}: ${e.toolCalls} tool call(s), ${e.ms}ms`);
    if (e.type === "retry") lines.push(`  round ${e.round}: HTTP ${e.status}, retrying in ${e.delayMs}ms`);
  }
  const lookups = out.toolCalls.filter((c) => c.name !== "answer");
  lines.push(
    `status     ${out.status}${out.error ? ` (${out.error})` : ""}`,
    `rounds     ${out.rounds}`,
    `tool calls ${out.toolCalls.length} (${out.toolCalls.map((c) => c.name).join(", ") || "none"})`,
    `parallel   ${out.maxCallsPerTurn} asked in one turn at most, ${out.maxParallel} ran together`,
    `latency    ${ms}ms`
  );
  if (out.status === "submitted") lines.push(`answer     ${String(out.result).slice(0, 200)}`);
  if (out.status === "no_tool_calls" && out.finalText) {
    lines.push(`text       ${out.finalText.replace(/\s+/g, " ").slice(0, 200)}`);
  }

  const answered = out.status === "submitted" || out.status === "exhausted";
  if (out.toolCalls.length === 0 || !answered) {
    const why =
      out.toolCalls.length === 0
        ? out.status === "no_tool_calls"
          ? "the model answered in text without calling a tool"
          : `no tool calls came back (${out.status})`
        : `tool calls came back, but the run ended in ${out.status}`;
    lines.push(`FAIL — ${why}. Quests will use the JSON fallback with this model.`);
    return { code: 1, lines };
  }
  // Judged on what the model ASKED for, not what ran: a turn with both
  // lookups, one of them with a misnamed argument, is still parallel tool
  // calling. Answering "no" there would wrongly write off the capability
  // this probe exists to confirm.
  const parallel =
    out.maxCallsPerTurn > 1
      ? `parallel: yes, ${out.maxCallsPerTurn} calls in one turn`
      : lookups.length > 1
        ? "parallel: no, one call per turn"
        : "parallel: not seen";
  const note = out.status === "submitted" ? "" : " Note: it never called answer.";
  lines.push(`PASS — tool calls returned; ${parallel}.${note}`);
  return { code: 0, lines };
}

async function main() {
  loadEnv();
  const report = await probe();
  for (const line of report.lines) console.log(line);
  process.exit(report.code);
}

// Run only as a script (tsx scripts/ai/probe-tools.ts), not when a test imports it.
if (/probe-tools\.[cm]?[jt]s$/.test(process.argv[1] ?? "")) {
  main().catch((err) => {
    console.error("ai:probe crashed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
