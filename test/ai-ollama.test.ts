import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  chatJSON,
  jsonObject,
  parseLooseJSON,
  runToolLoop,
  type LoopEvent,
  type TerminalOutcome,
  type ToolSpec,
} from "@/lib/ai/ollama";
import { DEFAULT_MODEL } from "@/lib/ai/config";

/**
 * lib/ai/ollama.ts against a scripted /api/chat. Nothing here reaches a real
 * model: every reply is what Ollama's API returns, played back by a mocked
 * fetch, so these pin down the loop's behaviour, not the model's.
 */

const CLOUD = "https://ollama.example";
const KEY = "sk-test-secret-key";

beforeEach(() => {
  vi.stubEnv("OLLAMA_BASE_URL", CLOUD);
  vi.stubEnv("OLLAMA_API_KEY", KEY);
  vi.stubEnv("OLLAMA_MODEL", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/* ── scripted model ─────────────────────────────────────────────── */

type Reply = Record<string, unknown> | Response | ((init: RequestInit) => Promise<Response>);

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A request body as sent: read loosely, since each test checks its own corner. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = any;

/** fetch that answers with `replies` in order and records every request. */
function model(...replies: Reply[]) {
  const sent: { url: string; headers: Record<string, string>; body: Sent }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    sent.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body)),
    });
    const next = replies.shift();
    if (!next) throw new Error("the test scripted no more replies");
    if (typeof next === "function") return next(init!);
    if (next instanceof Response) return next;
    return json(next);
  });
  return { spy, sent };
}

/** A fetch that never answers, but does honour its abort signal. */
const hang = (init: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
  });

interface ScriptedCall {
  name: string;
  args?: unknown;
  id?: string;
}
const toolTurn = (calls: ScriptedCall[], content = "") => ({
  model: DEFAULT_MODEL,
  message: {
    role: "assistant",
    content,
    tool_calls: calls.map((c, i) => ({
      ...(c.id ? { id: c.id } : {}),
      function: { index: i, name: c.name, arguments: c.args ?? {} },
    })),
  },
  done: true,
});
const textTurn = (content: string) => ({ model: DEFAULT_MODEL, message: { role: "assistant", content }, done: true });

/* ── tools ──────────────────────────────────────────────────────── */

const qParse = (args: unknown) => {
  const q = (args as { q?: unknown } | null)?.q;
  return typeof q === "string" && q
    ? ({ ok: true, value: { q } } as const)
    : ({ ok: false, error: "q must be a non-empty string" } as const);
};

function lookup(run: (v: { q: string }) => unknown = ({ q }) => ({ found: q })): ToolSpec<{ q: string }> & {
  run: ReturnType<typeof vi.fn>;
} {
  return {
    name: "lookup",
    description: "Look something up.",
    parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
    parse: qParse,
    run: vi.fn(run),
  };
}

function submit(judge: (v: { answer: string }) => TerminalOutcome = (v) => ({ accepted: true, result: v.answer })) {
  return {
    name: "submit",
    description: "Submit the answer.",
    parameters: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] },
    terminal: true,
    parse: (args: unknown) => {
      const answer = (args as { answer?: unknown } | null)?.answer;
      return typeof answer === "string"
        ? ({ ok: true, value: { answer } } as const)
        : ({ ok: false, error: "answer must be a string" } as const);
    },
    run: vi.fn(judge),
  } satisfies ToolSpec<{ answer: string }>;
}

const base = { system: "You are a test.", messages: [{ role: "user" as const, content: "go" }] };

/* ── request shape ──────────────────────────────────────────────── */

describe("runToolLoop: the request", () => {
  it("names the model the way the host does: the -cloud tag is only for a local Ollama", async () => {
    const { modelName } = await import("@/lib/ai/config");
    const at = (baseUrl: string, model: string) => modelName({ baseUrl, model, apiKey: "k" });
    expect(at("https://ollama.com", "deepseek-v4.1-flash:1214-cloud")).toBe("deepseek-v4.1-flash:1214");
    expect(at("https://ollama.com", "gemma4:cloud")).toBe("gemma4");
    expect(at("https://ollama.com", "gpt-oss:120b")).toBe("gpt-oss:120b");
    expect(at("http://localhost:11434", "gpt-oss:120b-cloud")).toBe("gpt-oss:120b-cloud");
    expect(at("https://notollama.com", "x:cloud")).toBe("x:cloud");
  });

  it("defaults to DeepSeek-V4.1-Flash-1214 and sends the tools as Ollama functions", async () => {
    const { sent } = model(textTurn("hi"));
    const tool = lookup();
    await runToolLoop({ ...base, tools: [tool], temperature: 0.3 });

    expect(sent).toHaveLength(1);
    const [req] = sent;
    expect(req.url).toBe(`${CLOUD}/api/chat`);
    expect(req.body.model).toBe("deepseek-v4.1-flash:1214-cloud");
    expect(req.body.model).toBe(DEFAULT_MODEL);
    expect(req.body.stream).toBe(false);
    expect(req.body.think).toBe(false);
    expect(req.body.options).toEqual({ temperature: 0.3 });
    expect(req.body.tools).toEqual([
      {
        type: "function",
        function: { name: "lookup", description: "Look something up.", parameters: tool.parameters },
      },
    ]);
    expect(req.body.messages).toEqual([
      { role: "system", content: "You are a test." },
      { role: "user", content: "go" },
    ]);
    expect(req.headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it("uses OLLAMA_MODEL, then opts.model, over the default", async () => {
    vi.stubEnv("OLLAMA_MODEL", "some-other:tag");
    const { sent } = model(textTurn("a"), textTurn("b"));
    await runToolLoop({ ...base, tools: [] });
    await runToolLoop({ ...base, tools: [], model: "explicit:tag", think: true });
    expect(sent[0].body.model).toBe("some-other:tag");
    expect(sent[1].body.model).toBe("explicit:tag");
    expect(sent[1].body.think).toBe(true);
  });

  it("sends no Authorization to a local Ollama, with or without a key", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "http://localhost:11434");
    vi.stubEnv("OLLAMA_API_KEY", "");
    const { sent } = model(textTurn("a"), textTurn("b"));
    await runToolLoop({ ...base, tools: [] });
    vi.stubEnv("OLLAMA_API_KEY", KEY);
    await runToolLoop({ ...base, tools: [] });
    expect(sent[0].url).toBe("http://localhost:11434/api/chat");
    expect(sent[0].headers.Authorization).toBeUndefined();
    expect(sent[1].headers.Authorization).toBeUndefined();
  });

  it("is 'unconfigured' without calling fetch when there is no model", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const spy = vi.spyOn(globalThis, "fetch");
    const out = await runToolLoop({ ...base, tools: [lookup()] });
    expect(out).toMatchObject({ status: "unconfigured", rounds: 0, toolCalls: [], maxParallel: 0, maxCallsPerTurn: 0 });
    expect(spy).not.toHaveBeenCalled();
  });

  it("is 'unconfigured' for a cloud URL with no key", async () => {
    vi.stubEnv("OLLAMA_API_KEY", "");
    const spy = vi.spyOn(globalThis, "fetch");
    expect((await runToolLoop({ ...base, tools: [] })).status).toBe("unconfigured");
    expect(spy).not.toHaveBeenCalled();
  });
});

/* ── the loop ───────────────────────────────────────────────────── */

describe("runToolLoop: tool calls", () => {
  it("runs a tool, returns its result, and finishes on an accepted submission", async () => {
    const { sent } = model(
      toolTurn([{ name: "lookup", args: { q: "burial" }, id: "call_1" }], "let me check"),
      toolTurn([{ name: "submit", args: { answer: "Untrue" }, id: "call_2" }])
    );
    const tool = lookup();
    const fin = submit();
    const out = await runToolLoop({ ...base, tools: [tool, fin] });

    expect(out.status).toBe("submitted");
    expect(out.result).toBe("Untrue");
    expect(out.rounds).toBe(2);
    expect(out.toolCalls.map((c) => [c.name, c.ok, c.round])).toEqual([
      ["lookup", true, 1],
      ["submit", true, 2],
    ]);
    expect(tool.run).toHaveBeenCalledWith({ q: "burial" }, expect.objectContaining({ signal: expect.anything() }));

    // The second request carries the assistant turn and the tool's result.
    const msgs = sent[1].body.messages;
    expect(msgs.slice(2)).toEqual([
      {
        role: "assistant",
        content: "let me check",
        tool_calls: [{ id: "call_1", function: { index: 0, name: "lookup", arguments: { q: "burial" } } }],
      },
      { role: "tool", tool_name: "lookup", tool_call_id: "call_1", content: JSON.stringify({ found: "burial" }) },
    ]);
  });

  it("runs the tool calls of one turn concurrently and returns results in call order", async () => {
    // Each run waits until ALL THREE have started. Run one at a time, the
    // first would wait forever and the deadline would end the loop instead.
    let started = 0;
    let release!: () => void;
    const allStarted = new Promise<void>((r) => (release = r));
    const delays: Record<string, number> = { a: 30, b: 0, c: 15 }; // finish out of order
    const tool = lookup(async ({ q }) => {
      if (++started === 3) release();
      await allStarted;
      await new Promise((r) => setTimeout(r, delays[q]));
      return { found: q };
    });
    const { sent } = model(
      toolTurn([
        { name: "lookup", args: { q: "a" }, id: "call_a" },
        { name: "lookup", args: { q: "b" }, id: "call_b" },
        { name: "lookup", args: { q: "c" }, id: "call_c" },
      ]),
      toolTurn([{ name: "submit", args: { answer: "done" } }])
    );
    const out = await runToolLoop({ ...base, tools: [tool, submit()], deadlineMs: 2_000 });

    expect(out.status).toBe("submitted");
    expect(out.maxParallel).toBe(3);
    expect(out.maxCallsPerTurn).toBe(3);
    expect(tool.run).toHaveBeenCalledTimes(3);
    const results = sent[1].body.messages.filter((m: { role: string }) => m.role === "tool");
    expect(results).toEqual([
      { role: "tool", tool_name: "lookup", tool_call_id: "call_a", content: '{"found":"a"}' },
      { role: "tool", tool_name: "lookup", tool_call_id: "call_b", content: '{"found":"b"}' },
      { role: "tool", tool_name: "lookup", tool_call_id: "call_c", content: '{"found":"c"}' },
    ]);
  });

  it("counts what the model asked for apart from what ran: one bad argument doesn't hide parallel calls", async () => {
    const tool = lookup();
    model(
      // Three lookups in one turn, but only one can run: one has a bad
      // argument, one names a tool that doesn't exist. The submit beside
      // them is not a lookup and isn't counted.
      toolTurn([
        { name: "lookup", args: { q: "a" } },
        { name: "lookup", args: { q: 42 } },
        { name: "lokup", args: { q: "b" } },
        { name: "submit", args: { answer: "early" } },
      ]),
      toolTurn([{ name: "submit", args: { answer: "a" } }])
    );
    const out = await runToolLoop({
      ...base,
      tools: [tool, submit(({ answer }) => (answer === "a" ? { accepted: true, result: answer } : { accepted: false }))],
    });
    expect(out.status).toBe("submitted");
    expect(tool.run).toHaveBeenCalledTimes(1);
    expect(out.maxParallel).toBe(1);
    expect(out.maxCallsPerTurn).toBe(3);

    // A call refused for budget was still asked for.
    model(
      toolTurn([
        { name: "lookup", args: { q: "a" } },
        { name: "lookup", args: { q: "b" } },
      ]),
      textTurn("ok")
    );
    const capped = await runToolLoop({ ...base, tools: [lookup()], maxToolCalls: 1 });
    expect(capped).toMatchObject({ maxParallel: 1, maxCallsPerTurn: 2 });
  });

  it("judges a terminal call last, after the same turn's lookups have returned", async () => {
    const evidence: string[] = [];
    const tool = lookup(async ({ q }) => {
      await new Promise((r) => setTimeout(r, 10));
      evidence.push(q);
      return { found: q };
    });
    const fin = submit(({ answer }) =>
      evidence.includes(answer) ? { accepted: true, result: answer } : { accepted: false, errors: ["no evidence"] }
    );
    // The model submits FIRST in the turn; the server still checks it last.
    model(
      toolTurn([
        { name: "submit", args: { answer: "x" } },
        { name: "lookup", args: { q: "x" } },
      ])
    );
    const out = await runToolLoop({ ...base, tools: [tool, fin] });
    expect(out).toMatchObject({ status: "submitted", result: "x", rounds: 1 });
  });

  it("feeds a rejected submission's errors back, then accepts the next one", async () => {
    const fin = submit(({ answer }) =>
      answer === "good" ? { accepted: true, result: { answer } } : { accepted: false, errors: ["step 2 names an unknown record"] }
    );
    const events: LoopEvent[] = [];
    const { sent } = model(
      toolTurn([{ name: "submit", args: { answer: "bad" }, id: "s1" }]),
      toolTurn([{ name: "submit", args: { answer: "good" }, id: "s2" }])
    );
    const out = await runToolLoop({ ...base, tools: [fin], onEvent: (e) => events.push(e) });

    expect(out).toMatchObject({ status: "submitted", result: { answer: "good" }, rounds: 2 });
    expect(sent[1].body.messages.at(-1)).toEqual({
      role: "tool",
      tool_name: "submit",
      tool_call_id: "s1",
      content: JSON.stringify({ accepted: false, errors: ["step 2 names an unknown record"] }),
    });
    expect(events.filter((e) => e.type === "submit").map((e) => (e as { accepted: boolean }).accepted)).toEqual([
      false,
      true,
    ]);
    expect(out.toolCalls.map((c) => c.ok)).toEqual([false, true]);
  });

  it("answers an unknown tool with the list of real ones", async () => {
    const { sent } = model(toolTurn([{ name: "delete_everything", args: {} }]), textTurn("ok"));
    const out = await runToolLoop({ ...base, tools: [lookup()] });
    const result = JSON.parse(sent[1].body.messages.at(-1).content);
    expect(result.error).toMatch(/Unknown tool "delete_everything"/);
    expect(result.error).toMatch(/lookup/);
    expect(out.toolCalls[0]).toMatchObject({ name: "delete_everything", ok: false });
  });

  it("accepts arguments as a JSON string, and echoes them back as an object", async () => {
    const tool = lookup();
    const { sent } = model(toolTurn([{ name: "lookup", args: '{"q":"stringly"}' }]), textTurn("ok"));
    await runToolLoop({ ...base, tools: [tool] });
    expect(tool.run).toHaveBeenCalledWith({ q: "stringly" }, expect.anything());
    expect(sent[1].body.messages[2].tool_calls[0].function.arguments).toEqual({ q: "stringly" });
  });

  it("answers invalid JSON arguments with an error, without running the tool", async () => {
    const tool = lookup();
    const { sent } = model(toolTurn([{ name: "lookup", args: '{"q": nope' }]), textTurn("ok"));
    const out = await runToolLoop({ ...base, tools: [tool] });
    expect(tool.run).not.toHaveBeenCalled();
    expect(JSON.parse(sent[1].body.messages.at(-1).content).error).toMatch(/not valid JSON/);
    expect(sent[1].body.messages[2].tool_calls[0].function.arguments).toEqual({});
    expect(out.toolCalls[0].ok).toBe(false);
  });

  it("answers arguments that fail the tool's own validation with its error", async () => {
    const tool = lookup();
    const { sent } = model(toolTurn([{ name: "lookup", args: { q: 42 } }]), textTurn("ok"));
    await runToolLoop({ ...base, tools: [tool] });
    expect(tool.run).not.toHaveBeenCalled();
    expect(JSON.parse(sent[1].body.messages.at(-1).content)).toEqual({ error: "q must be a non-empty string" });
  });

  it("turns a throwing tool into an {error} result and keeps going", async () => {
    const tool = lookup(() => {
      throw new Error("catalogue offline");
    });
    const { sent } = model(toolTurn([{ name: "lookup", args: { q: "x" } }]), toolTurn([{ name: "submit", args: { answer: "y" } }]));
    const out = await runToolLoop({ ...base, tools: [tool, submit()] });
    expect(out.status).toBe("submitted");
    expect(JSON.parse(sent[1].body.messages.at(-1).content)).toEqual({ error: "catalogue offline" });
    expect(out.toolCalls[0]).toMatchObject({ name: "lookup", ok: false });
  });

  it("treats a throwing parse like any tool error, for lookups and submissions alike", async () => {
    const boom = () => {
      throw new Error("parser bug");
    };
    const tool: ToolSpec<{ q: string }> = { ...lookup(), parse: boom };
    const fin: ToolSpec<{ answer: string }> = { ...submit(), parse: boom };
    const { sent } = model(
      toolTurn([
        { name: "lookup", args: { q: "x" } },
        { name: "submit", args: { answer: "y" } },
      ]),
      textTurn("giving up")
    );
    const out = await runToolLoop({ ...base, tools: [tool, fin], maxRounds: 2 });
    const results = sent[1].body.messages.filter((m: { role: string }) => m.role === "tool");
    expect(JSON.parse(results[0].content)).toEqual({ error: "parser bug" });
    expect(JSON.parse(results[1].content)).toEqual({ accepted: false, errors: ["parser bug"] });
    expect(out.status).toBe("exhausted");
  });

  it("enforces maxToolCalls across the run; the excess is answered, not run", async () => {
    const tool = lookup();
    const { sent } = model(
      toolTurn([
        { name: "lookup", args: { q: "1" } },
        { name: "lookup", args: { q: "2" } },
      ]),
      toolTurn([
        { name: "lookup", args: { q: "3" } },
        { name: "lookup", args: { q: "4" } },
      ]),
      toolTurn([{ name: "submit", args: { answer: "z" } }])
    );
    const out = await runToolLoop({ ...base, tools: [tool, submit()], maxToolCalls: 3 });
    expect(out.status).toBe("submitted"); // submitting never spends the budget
    expect(tool.run).toHaveBeenCalledTimes(3);
    const last = sent[2].body.messages.filter((m: { role: string }) => m.role === "tool").slice(-2);
    expect(JSON.parse(last[0].content)).toEqual({ found: "3" });
    expect(JSON.parse(last[1].content).error).toMatch(/budget exhausted \(3 calls\).*submit/);
    expect(out.toolCalls.filter((c) => c.name === "lookup")).toHaveLength(3);
  });

  it("is 'exhausted' after maxRounds without a submission", async () => {
    const { spy } = model(
      toolTurn([{ name: "lookup", args: { q: "1" } }]),
      toolTurn([{ name: "lookup", args: { q: "2" } }]),
      toolTurn([{ name: "lookup", args: { q: "3" } }])
    );
    const out = await runToolLoop({ ...base, tools: [lookup(), submit()], maxRounds: 3 });
    expect(out.status).toBe("exhausted");
    expect(out.rounds).toBe(3);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("counts a rejected submission as a round", async () => {
    model(
      toolTurn([{ name: "submit", args: { answer: "a" } }]),
      toolTurn([{ name: "submit", args: { answer: "b" } }])
    );
    const out = await runToolLoop({
      ...base,
      tools: [submit(() => ({ accepted: false, errors: ["no"] }))],
      maxRounds: 2,
    });
    expect(out).toMatchObject({ status: "exhausted", rounds: 2 });
  });

  it("truncates long tool results, marking the cut", async () => {
    const tool = lookup(() => ({ blob: "x".repeat(5_000) }));
    const { sent } = model(toolTurn([{ name: "lookup", args: { q: "big" } }]), textTurn("ok"));
    await runToolLoop({ ...base, tools: [tool], maxToolResultChars: 200 });
    const content: string = sent[1].body.messages.at(-1).content;
    expect(content.length).toBeLessThanOrEqual(200);
    expect(content).toMatch(/truncated: 5011 chars total\]$/);
    expect(content.startsWith('{"blob":"xxx')).toBe(true);
  });

  it("holds the cap even when it is smaller than the truncation marker", async () => {
    const tool = lookup(() => "y".repeat(500));
    const small = model(toolTurn([{ name: "lookup", args: { q: "a" } }]), textTurn("ok"));
    await runToolLoop({ ...base, tools: [tool], maxToolResultChars: 20 });
    const content: string = small.sent[1].body.messages.at(-1).content;
    expect(content.length).toBeLessThanOrEqual(20);
    expect(content).toMatch(/^ …\[truncated/); // the marker wins over 0 chars of data

    const none = model(toolTurn([{ name: "lookup", args: { q: "b" } }]), textTurn("ok"));
    await runToolLoop({ ...base, tools: [tool], maxToolResultChars: 0 });
    expect(none.sent[1].body.messages.at(-1).content).toBe("");
  });

  it("only reads the first submission of a turn", async () => {
    const fin = submit(() => ({ accepted: false, errors: ["nope"] }));
    const { sent } = model(
      toolTurn([
        { name: "submit", args: { answer: "a" } },
        { name: "submit", args: { answer: "b" } },
      ]),
      textTurn("bye")
    );
    await runToolLoop({ ...base, tools: [fin] });
    expect(fin.run).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sent[1].body.messages.at(-1).content).error).toMatch(/Only one submission/);
  });

  it("ignores a throwing onEvent", async () => {
    model(toolTurn([{ name: "submit", args: { answer: "a" } }]));
    const out = await runToolLoop({
      ...base,
      tools: [submit()],
      onEvent: () => {
        throw new Error("logger broke");
      },
    });
    expect(out.status).toBe("submitted");
  });
});

/* ── text answers ───────────────────────────────────────────────── */

describe("runToolLoop: text answers", () => {
  it("is 'no_tool_calls' when the model answers in text and never calls a tool", async () => {
    const { spy } = model(textTurn("I think the answer is 42."));
    const out = await runToolLoop({ ...base, tools: [lookup(), submit()] });
    expect(out).toMatchObject({ status: "no_tool_calls", finalText: "I think the answer is 42.", rounds: 1 });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("nudges once when the model researched and then answered in prose", async () => {
    const { sent } = model(
      toolTurn([{ name: "lookup", args: { q: "a" } }]),
      textTurn("Here is your quest: …"),
      toolTurn([{ name: "submit", args: { answer: "a" } }])
    );
    const out = await runToolLoop({ ...base, tools: [lookup(), submit()] });
    expect(out.status).toBe("submitted");
    const msgs = sent[2].body.messages;
    expect(msgs.at(-2)).toEqual({ role: "assistant", content: "Here is your quest: …" });
    expect(msgs.at(-1).role).toBe("user");
    expect(msgs.at(-1).content).toMatch(/calling submit/);
  });

  it("gives up after the nudge if the model still won't submit", async () => {
    model(toolTurn([{ name: "lookup", args: { q: "a" } }]), textTurn("prose"), textTurn("more prose"));
    const out = await runToolLoop({ ...base, tools: [lookup(), submit()] });
    expect(out).toMatchObject({ status: "exhausted", finalText: "more prose", rounds: 3 });
  });

  it("without a terminal tool, a text answer after tool use ends the run", async () => {
    model(toolTurn([{ name: "lookup", args: { q: "a" } }]), textTurn("final"));
    const out = await runToolLoop({ ...base, tools: [lookup()] });
    expect(out).toMatchObject({ status: "no_tool_calls", finalText: "final", rounds: 2 });
    expect(out.toolCalls).toHaveLength(1);
  });
});

/* ── failures ───────────────────────────────────────────────────── */

describe("runToolLoop: failures", () => {
  it("retries a 429 once, then carries on", async () => {
    const events: LoopEvent[] = [];
    const { spy } = model(
      json({ error: "rate limited" }, 429, { "retry-after": "0" }),
      toolTurn([{ name: "submit", args: { answer: "a" } }])
    );
    const out = await runToolLoop({ ...base, tools: [submit()], onEvent: (e) => events.push(e) });
    expect(out.status).toBe("submitted");
    expect(out.rounds).toBe(1); // a retry is not a round
    expect(spy).toHaveBeenCalledTimes(2);
    expect(events.find((e) => e.type === "retry")).toEqual({ type: "retry", round: 1, status: 429, delayMs: 0 });
  });

  it("retries a 503 with the default backoff, but only once", async () => {
    const { spy } = model(json({ error: "busy" }, 503), json({ error: "still busy" }, 503));
    const t0 = Date.now();
    const out = await runToolLoop({ ...base, tools: [submit()] });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ status: "error", error: "HTTP 503: still busy", rounds: 0 });
  });

  it("doesn't retry when the deadline can't fit it", async () => {
    const { spy } = model(json({ error: "busy" }, 503));
    const out = await runToolLoop({ ...base, tools: [submit()], deadlineMs: 800 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(out.status).toBe("error");
  });

  it("is 'error' on a 500, without retrying, and never repeats the key", async () => {
    const { spy } = model(json({ error: `model failed for key ${KEY}` }, 500));
    const out = await runToolLoop({ ...base, tools: [submit()] });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(out.status).toBe("error");
    expect(out.error).toMatch(/^HTTP 500: model failed for key \[redacted\]$/);
    expect(JSON.stringify(out)).not.toContain(KEY);
  });

  it("redacts the key before cutting an error short, so no prefix of it survives the cut", async () => {
    // Echoed by a gateway around the 200-character cut: cut first, then
    // redacted, the kept half of the key no longer matched and went out.
    for (const at of [170, 185, 195]) {
      model(json({ error: `${"x".repeat(at)} unauthorized key ${KEY}` }, 401));
      const out = await runToolLoop({ ...base, tools: [] });
      expect(out.status).toBe("error");
      expect(out.error).not.toMatch(/sk-/);
      expect(out.error!.length).toBeLessThanOrEqual("HTTP 401: ".length + 200);
    }
    // The same for the network cause, cut at 120.
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new TypeError("fetch failed", { cause: new Error(`${"y".repeat(110)}${KEY}`) })
    );
    const out = await runToolLoop({ ...base, tools: [] });
    expect(out.error).toMatch(/^network: fetch failed \(y+\[redac/);
    expect(out.error).not.toMatch(/sk-/);
  });

  it("is 'error' on a network failure and on a response with no message", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await runToolLoop({ ...base, tools: [] })).toMatchObject({ status: "error", error: "network: fetch failed" });
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" }) })
    );
    expect((await runToolLoop({ ...base, tools: [] })).error).toBe("network: fetch failed (ENOTFOUND)");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json({ done: true }));
    expect((await runToolLoop({ ...base, tools: [] })).status).toBe("error");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("<html>gateway</html>", { status: 200 }));
    expect((await runToolLoop({ ...base, tools: [] })).status).toBe("error");
  });

  it("is 'timeout' when the deadline passes during a request", async () => {
    model(hang);
    const t0 = Date.now();
    const out = await runToolLoop({ ...base, tools: [submit()], deadlineMs: 100 });
    expect(out.status).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("is 'timeout' when the transport itself ignores its abort signal", async () => {
    // Not `hang`: this one never settles even once aborted, so only racing
    // the fetch against the signal gets the loop out.
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>(() => {}));
    const t0 = Date.now();
    expect(await runToolLoop({ ...base, tools: [submit()], deadlineMs: 100 })).toMatchObject({ status: "timeout" });
    expect(await runToolLoop({ ...base, tools: [submit()], requestTimeoutMs: 50 })).toMatchObject({
      status: "timeout",
      error: "request timed out after 50ms",
    });
    expect(await chatJSON({ system: "s", user: "u", timeoutMs: 50 })).toEqual({ ok: false, reason: "timeout" });
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("is 'timeout' when a submission's validator never settles", async () => {
    const stuck: ToolSpec<{ answer: string }> = { ...submit(), run: () => new Promise<TerminalOutcome>(() => {}) };
    model(toolTurn([{ name: "submit", args: { answer: "a" } }]));
    const t0 = Date.now();
    const out = await runToolLoop({ ...base, tools: [stuck], deadlineMs: 150 });
    expect(out).toMatchObject({ status: "timeout", rounds: 1 });
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("treats an Infinity deadline or timeout as no limit, not as an instant timeout", async () => {
    // setTimeout fires after 1 ms for any delay past 2^31-1 ms, Infinity included.
    const warn = vi.spyOn(process, "emitWarning");
    const later = (body: unknown) => () => new Promise<Response>((r) => setTimeout(() => r(json(body)), 30));
    model(later(textTurn("hi")), later(textTurn("hi")), later(textTurn('{"a":1}')));
    expect(await runToolLoop({ ...base, tools: [], deadlineMs: Infinity, requestTimeoutMs: Infinity })).toMatchObject({
      status: "no_tool_calls",
      finalText: "hi",
    });
    // NaN is no limit at all: the default stands.
    expect((await runToolLoop({ ...base, tools: [], deadlineMs: NaN })).status).toBe("no_tool_calls");
    expect(await chatJSON({ system: "s", user: "u", timeoutMs: Infinity })).toMatchObject({ ok: true, data: { a: 1 } });
    expect(warn.mock.calls.map((c) => String(c[1] ?? c[0]))).not.toContainEqual(
      expect.stringMatching(/TimeoutOverflow/)
    );
  });

  it("is 'timeout' when the deadline passes during a tool that ignores its signal", async () => {
    const stuck = lookup(() => new Promise(() => {}));
    model(toolTurn([{ name: "lookup", args: { q: "a" } }]));
    const t0 = Date.now();
    const out = await runToolLoop({ ...base, tools: [stuck], deadlineMs: 150 });
    expect(out).toMatchObject({ status: "timeout", rounds: 1 });
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("hands tools the run's signal, which aborts at the deadline", async () => {
    let seen: AbortSignal | undefined;
    const tool: ToolSpec<{ q: string }> = {
      ...lookup(),
      run: (_v, ctx) => {
        seen = ctx.signal;
        return new Promise(() => {});
      },
    };
    model(toolTurn([{ name: "lookup", args: { q: "a" } }]));
    await runToolLoop({ ...base, tools: [tool], deadlineMs: 80 });
    expect(seen?.aborted).toBe(true);
  });

  it("is 'timeout' when a single request outlives requestTimeoutMs", async () => {
    model(hang);
    const out = await runToolLoop({ ...base, tools: [submit()], requestTimeoutMs: 50 });
    expect(out).toMatchObject({ status: "timeout", error: "request timed out after 50ms" });
  });

  it("stops on the caller's abort, mid-request", async () => {
    const ctl = new AbortController();
    model((init) => {
      setTimeout(() => ctl.abort(), 20);
      return hang(init);
    });
    const out = await runToolLoop({ ...base, tools: [submit()], signal: ctl.signal });
    expect(out).toMatchObject({ status: "error", error: "aborted" });
  });

  it("doesn't call the model at all if the caller already aborted", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const out = await runToolLoop({ ...base, tools: [submit()], signal: AbortSignal.abort() });
    expect(out.status).toBe("error");
    expect(spy).not.toHaveBeenCalled();
  });

  it("reads a caller's timeout signal as 'timeout'", async () => {
    model(hang);
    const out = await runToolLoop({ ...base, tools: [submit()], signal: AbortSignal.timeout(50) });
    expect(out.status).toBe("timeout");
  });

  it("throws on duplicate tool names — a programmer error, not a model one", async () => {
    await expect(runToolLoop({ ...base, tools: [lookup(), lookup()] })).rejects.toThrow(/duplicate tool "lookup"/);
  });
});

/* ── chatJSON ───────────────────────────────────────────────────── */

describe("chatJSON", () => {
  it("sends a JSON-format chat with the system prompt and the user turn", async () => {
    const { sent } = model(textTurn('{"moods":["tender"]}'));
    const out = await chatJSON({ system: "sys", user: "hello", temperature: 0.4 });
    expect(out).toEqual({ ok: true, data: { moods: ["tender"] }, raw: '{"moods":["tender"]}' });
    expect(sent[0].url).toBe(`${CLOUD}/api/chat`);
    expect(sent[0].headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(sent[0].body).toEqual({
      model: DEFAULT_MODEL,
      stream: false,
      format: "json",
      options: { temperature: 0.4 },
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hello" },
      ],
    });
  });

  it("passes a JSON schema through as the format, and prior messages before the user turn", async () => {
    const schema = { type: "object", properties: { a: { type: "number" } }, required: ["a"] };
    const { sent } = model(textTurn('{"a":1}'));
    await chatJSON({
      system: "sys",
      messages: [{ role: "assistant", content: "earlier" }],
      user: "now",
      format: schema,
      think: false,
    });
    expect(sent[0].body.format).toEqual(schema);
    expect(sent[0].body.think).toBe(false);
    expect(sent[0].body.messages.map((m: { content: string }) => m.content)).toEqual(["sys", "earlier", "now"]);
  });

  it("parses fenced JSON and JSON wrapped in prose", async () => {
    model(textTurn('```json\n{"order":[2,0]}\n```'), textTurn('Sure! Here it is: {"order":[1]} Hope that helps.'));
    expect(await chatJSON({ system: "s", user: "u" })).toMatchObject({ ok: true, data: { order: [2, 0] } });
    expect(await chatJSON({ system: "s", user: "u" })).toMatchObject({ ok: true, data: { order: [1] } });
  });

  it("is 'parse' for garbage, a missing message, or a non-JSON body", async () => {
    model(textTurn("I'd rather not."), { done: true }, new Response("<html/>", { status: 200 }));
    expect(await chatJSON({ system: "s", user: "u" })).toEqual({ ok: false, reason: "parse" });
    expect(await chatJSON({ system: "s", user: "u" })).toEqual({ ok: false, reason: "parse" });
    expect(await chatJSON({ system: "s", user: "u" })).toEqual({ ok: false, reason: "parse" });
  });

  it("is 'http' with the status, 'network' on a throw, 'timeout' past timeoutMs", async () => {
    model(json({ error: "nope" }, 502));
    expect(await chatJSON({ system: "s", user: "u" })).toEqual({ ok: false, reason: "http", status: 502 });
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await chatJSON({ system: "s", user: "u" })).toEqual({ ok: false, reason: "network" });
    model(hang);
    expect(await chatJSON({ system: "s", user: "u", timeoutMs: 30 })).toEqual({ ok: false, reason: "timeout" });
  });

  it("reads a caller's abort as 'timeout'", async () => {
    const ctl = new AbortController();
    model((init) => {
      setTimeout(() => ctl.abort(), 10);
      return hang(init);
    });
    expect(await chatJSON({ system: "s", user: "u", signal: ctl.signal })).toEqual({ ok: false, reason: "timeout" });
  });

  it("is 'unconfigured' without calling fetch", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const spy = vi.spyOn(globalThis, "fetch");
    expect(await chatJSON({ system: "s", user: "u" })).toEqual({ ok: false, reason: "unconfigured" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("takes an explicit config, e.g. the ingest job's local default", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const { sent } = model(textTurn("{}"));
    const out = await chatJSON({
      system: "s",
      user: "u",
      config: { baseUrl: "http://127.0.0.1:11434", model: "m:1", apiKey: undefined },
    });
    expect(out.ok).toBe(true);
    expect(sent[0].url).toBe("http://127.0.0.1:11434/api/chat");
    expect(sent[0].body.model).toBe("m:1");
  });

  it("with requireKey: false, calls any base URL without a key — and still sends a key only off localhost", async () => {
    vi.stubEnv("OLLAMA_API_KEY", "");
    const { sent } = model(textTurn("{}"), textTurn("{}"), textTurn("{}"));
    for (const url of ["http://192.168.1.50:11434", "http://ollama:11434"]) {
      vi.stubEnv("OLLAMA_BASE_URL", url);
      expect(await chatJSON({ system: "s", user: "u" })).toEqual({ ok: false, reason: "unconfigured" });
      expect((await chatJSON({ system: "s", user: "u", requireKey: false })).ok).toBe(true);
    }
    expect(sent.map((s) => s.url)).toEqual(["http://192.168.1.50:11434/api/chat", "http://ollama:11434/api/chat"]);
    expect(sent.every((s) => s.headers.Authorization === undefined)).toBe(true);

    vi.stubEnv("OLLAMA_API_KEY", KEY); // a keyed LAN box gets the key, as it always did
    await chatJSON({ system: "s", user: "u", requireKey: false });
    expect(sent[2].headers.Authorization).toBe(`Bearer ${KEY}`);

    vi.stubEnv("OLLAMA_BASE_URL", ""); // but a URL is still required
    expect(await chatJSON({ system: "s", user: "u", requireKey: false })).toEqual({ ok: false, reason: "unconfigured" });
  });
});

describe("jsonObject", () => {
  it.each([
    [{ a: 1 }, { a: 1 }],
    [[{ a: 1 }], { a: 1 }], // the old /\{…\}/ extraction accepted this
  ])("takes %j as %j", (data, want) => {
    expect(jsonObject(data)).toEqual(want);
  });

  it.each([[[{ a: 1 }, { b: 2 }]], [[1]], [[]], [null], ["{}"], [42], [undefined]])("rejects %j", (data) => {
    expect(jsonObject(data)).toBeNull();
  });
});

describe("parseLooseJSON", () => {
  it.each([
    ['{"a":1}', { a: 1 }],
    ["  ```json\n{\"a\":1}\n```  ", { a: 1 }],
    ["```\n[1,2]\n```", [1, 2]],
    ['text before {"a":{"b":2}} text after', { a: { b: 2 } }],
    ["[1, 2]", [1, 2]],
  ])("parses %j", (raw, want) => {
    expect(parseLooseJSON(raw)).toEqual(want);
  });

  it.each(["", "no json here", "{broken", "} backwards {", "42", '"just a string"', "null"])(
    "rejects %j",
    (raw) => {
      expect(parseLooseJSON(raw)).toBeUndefined();
    }
  );
});
