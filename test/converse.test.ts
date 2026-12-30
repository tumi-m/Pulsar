import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _forgetModel, modelCan, plainName } from "@/lib/ai/can";
import type { AiConfig } from "@/lib/ai/config";
import { converse, type ConverseOptions, type TalkEvent, type TalkTool } from "@/lib/ai/converse";

/**
 * The Selector's conversation with the model: streamed, with several look-ups
 * at a time. The model is a script here; what it is sent and what the listener
 * is told are both checked.
 */

const KEY = "sk-converse-test-key";
const config: AiConfig = { baseUrl: "https://ollama.example", apiKey: KEY, model: "deepseek-v4.1-flash:1214-cloud" } as AiConfig;

type Part = Record<string, unknown>;
/** A body in lines, split where the network might: in the middle of them. */
const streamed = (parts: Part[], done = true, cut = 7) => {
  const bytes = new TextEncoder().encode([...parts.map((message) => ({ message })), ...(done ? [{ done: true }] : [])].map((x) => JSON.stringify(x)).join("\n"));
  return new Response(
    new ReadableStream({
      start(c) {
        for (let i = 0; i < bytes.length; i += cut) c.enqueue(bytes.slice(i, i + cut));
        c.close();
      },
    })
  );
};
const says = (...words: string[]) => streamed(words.map((content) => ({ role: "assistant", content })));
const calls = (text: string, ...list: [string, unknown][]) =>
  streamed([...(text ? [{ content: text }] : []), { content: "", tool_calls: list.map(([name, args], index) => ({ id: `c${index}`, function: { index, name, arguments: args } })) }]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sent: any[] = [];
const script = (...turns: (Response | (() => Response | Promise<Response>))[]) => {
  sent = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
    sent.push(JSON.parse(String(init?.body)));
    const t = turns.shift();
    if (!t) throw new TypeError("fetch failed");
    return typeof t === "function" ? t() : t;
  });
};

const look: TalkTool<string> = {
  name: "look",
  description: "Look something up.",
  parameters: { type: "object", properties: { q: { type: "string" } } },
  doing: (q) => `Looking for ${q}`,
  found: (r) => r !== "nothing",
  parse: (v) => (typeof (v as { q?: unknown }).q === "string" ? { ok: true, value: (v as { q: string }).q } : { ok: false, error: "q is needed" }),
  run: (q) => (q === "ghost" ? "nothing" : `found ${q}`),
};
const show: TalkTool<number> = { name: "show", description: "Show.", parameters: { type: "object" }, closing: true, found: (r) => r === "shown", parse: (v) => ({ ok: true, value: Number((v as { n?: number }).n ?? 0) }), run: (n) => (n ? "shown" : "no such number") };

const run = async (o: Partial<ConverseOptions> = {}) => {
  const heard: TalkEvent[] = [];
  const out = await converse({ messages: [{ role: "user", content: "hello" }], tools: [look, show], onEvent: (e) => heard.push(e), config, ...o });
  return { out, heard };
};

beforeEach(() => _forgetModel());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("converse", () => {
  it("hands an answer over as it is written, whole letters and all", async () => {
    script(streamed([{ content: "Björk, " }, { content: "日本 " }, { content: "🌙." }], true, 1));
    const { out, heard } = await run();
    expect(out).toMatchObject({ status: "answered", text: "Björk, 日本 🌙.", rounds: 1, lookups: 0 });
    expect(heard.map((e) => (e.type === "text" ? e.text : e.type))).toEqual(["Björk, ", "日本 ", "🌙."]);
    expect(sent[0]).toMatchObject({ model: "deepseek-v4.1-flash:1214-cloud", stream: true, think: false });
  });

  it("starts every look-up of a turn before waiting for any", async () => {
    let running = 0;
    let most = 0;
    const slow: TalkTool<string> = { ...look, run: async (q) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return `found ${q}`;
    } };
    script(calls("One moment.", ["look", { q: "a" }], ["look", { q: "b" }], ["look", { q: "c" }]), says("Here."));
    const { out, heard } = await run({ tools: [slow, show] });
    expect(most).toBe(3);
    expect(out).toMatchObject({ status: "answered", text: "Here.", rounds: 2, lookups: 3 });
    // What it said on the way is taken back, and each look-up is seen to start and end.
    expect(heard.filter((e) => e.type === "aside")).toHaveLength(1);
    expect(heard.filter((e) => e.type === "step" && e.state === "on")).toHaveLength(3);
    expect(heard.filter((e) => e.type === "step" && e.state === "done")).toHaveLength(3);
    // Each answer goes back under the call it belongs to.
    expect(sent[1].messages.slice(-3)).toEqual(["a", "b", "c"].map((q, i) => ({ role: "tool", tool_name: "look", tool_call_id: `c${i}`, content: JSON.stringify(`found ${q}`) })));
  });

  it("ends when it has said something and put something on the counter", async () => {
    script(calls("Try this.", ["show", { n: 4 }]));
    const { out, heard } = await run();
    expect(out).toMatchObject({ status: "answered", text: "Try this.", rounds: 1, lookups: 0 });
    expect(heard.some((e) => e.type === "aside")).toBe(false);
  });

  it("isn't done when all it has said is that it is about to look", async () => {
    script(calls("Let’s see what’s in there.", ["show", { n: 4 }]), says("One record, and a quiet one."));
    const { out, heard } = await run();
    expect(out).toMatchObject({ status: "answered", text: "One record, and a quiet one.", rounds: 2 });
    expect(heard.map((e) => e.type)).toContain("aside");
    expect(sent[1].messages.at(-1)).toMatchObject({ role: "system", content: expect.stringContaining("Now the answer itself") });
  });
  it("lets that stand when nothing comes after it, and asks no more than once", async () => {
    script(calls("Let me have a look.", ["show", { n: 4 }]), says(""));
    const first = await run();
    expect(first.out).toMatchObject({ status: "answered", text: "Let me have a look.", rounds: 2 });
    expect(first.heard.filter((e) => e.type === "text").at(-1)).toEqual({ type: "text", text: "Let me have a look." });
    script(calls("Let me see.", ["show", { n: 4 }]), calls("Hold on.", ["show", { n: 4 }]));
    expect((await run()).out).toMatchObject({ status: "answered", text: "Hold on.", rounds: 2 });
  });
  it.each(["Let me put this on for you.", "Let’s see: it’s Pink Moon. Nothing else is in there.", "Right, Pink Moon it is.", "Playing it now.", "Look no further than Pink Moon."])("takes %s for the answer it is", async (words) => {
    script(calls(words, ["show", { n: 4 }]));
    expect((await run()).out).toMatchObject({ status: "answered", text: words, rounds: 1 });
  });

  it("goes round again when what it showed doesn't exist", async () => {
    script(calls("Try this.", ["show", { n: 0 }]), calls("This one, then.", ["show", { n: 2 }]));
    const { out } = await run();
    expect(out).toMatchObject({ status: "answered", text: "This one, then.", rounds: 2 });
    expect(sent[1].messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringContaining("no such number") });
  });

  it("tells the model what was wrong with a call, instead of failing", async () => {
    script(calls("", ["look", {}], ["steal", { q: "x" }], ["look", '{"q":"from a string"}'], ["look", { q: "ghost" }]), says("Done."));
    const { out, heard } = await run();
    expect(out.status).toBe("answered");
    const back = sent[1].messages.filter((m: { role: string }) => m.role === "tool").map((m: { content: string }) => m.content);
    expect(back[0]).toContain("q is needed");
    expect(back[1]).toContain('no tool called \\"steal\\"');
    expect(back[2]).toContain("found from a string");
    expect(heard.filter((e) => e.type === "step" && e.state === "none")).toHaveLength(1);
  });

  it("stops looking things up after so many, and says when the last round is", async () => {
    script(calls("", ["look", { q: "a" }], ["look", { q: "b" }], ["look", { q: "c" }]), says("Right."));
    const { out } = await run({ maxLookups: 2, maxRounds: 2 });
    expect(out.status).toBe("answered");
    expect(sent[1].messages.some((m: { content: string }) => m.content.includes("No more look-ups"))).toBe(true);
    expect(sent[1].messages.at(-1)).toMatchObject({ role: "system", content: expect.stringContaining("last look-up") });
  });

  it("doesn't look the same thing up twice, unless the first time fell over", async () => {
    let falls = 1;
    const shaky: TalkTool<string> = { ...look, name: "shaky", run: (q) => (falls-- > 0 ? Promise.reject(new Error("fell over")) : `found ${q}`) };
    const tried = vi.fn(look.run);
    script(calls("", ["look", { q: "Rain" }], ["look", { q: "rain" }], ["shaky", { q: "x" }]), calls("", ["look", { q: "rain" }], ["shaky", { q: "x" }]), says("Here."));
    const { out, heard } = await run({ tools: [{ ...look, run: tried }, shaky, show] });
    expect(out).toMatchObject({ status: "answered", lookups: 3 });
    expect(tried).toHaveBeenCalledTimes(1);
    expect(heard.filter((e) => e.type === "step" && e.state === "on")).toHaveLength(3);
    const back = sent[2].messages.filter((m: { role: string }) => m.role === "tool").map((m: { content: string }) => m.content);
    expect(back[1]).toContain("asked that already");
    expect(back[4]).toContain("found x");
  });

  it("is called in to answer when it has looked for long enough", async () => {
    const wait = () => new Promise((r) => setTimeout(r, 12));
    const again = (q: string) => async () => (await wait(), calls("", ["look", { q }]));
    script(again("a"), again("b"), says("Here."));
    const { out, heard } = await run({ lookForMs: 5 });
    expect(out).toMatchObject({ status: "answered", text: "Here.", rounds: 3, lookups: 1 });
    expect(sent[1].messages.at(-1)).toMatchObject({ role: "system", content: expect.stringContaining("last look-up") });
    // One it asks for all the same isn't made, and it is told so once and not every time.
    expect(heard.filter((e) => e.type === "step" && e.state === "on")).toHaveLength(1);
    expect(sent[2].messages.filter((m: { role: string }) => m.role === "system")).toHaveLength(1);
    expect(sent[2].messages.at(-1).content).toContain("No more look-ups");
  });

  it("thinks when asked to, and answers without when the model can't", async () => {
    script(streamed([{ thinking: "hm" }, { thinking: "mm" }, { content: "Yes." }]));
    const a = await run({ think: true });
    expect(sent[0].think).toBe(true);
    expect(a.heard.filter((e) => e.type === "thinking")).toHaveLength(1);
    expect(a.out.text).toBe("Yes.");
    script(new Response('{"error":"this model does not support thinking"}', { status: 400 }), says("Fine."));
    const b = await run({ think: true });
    expect(b.out).toMatchObject({ status: "answered", text: "Fine." });
    expect(sent.map((s) => s.think)).toEqual([true, false]);
  });

  it("sends a picture with the question", async () => {
    script(says("A beach."));
    await run({ messages: [{ role: "user", content: "this?", images: ["/9j/abc"] }] });
    expect(sent[0].messages[0]).toEqual({ role: "user", content: "this?", images: ["/9j/abc"] });
  });

  it("asks once more when the host is busy, and not when it is refused", async () => {
    script(new Response("busy", { status: 503, headers: { "retry-after": "0" } }), says("Hello."));
    expect((await run()).out).toMatchObject({ status: "answered", text: "Hello." });
    script(new Response("no", { status: 401 }), says("Never."));
    expect((await run()).out).toMatchObject({ status: "failed" });
    expect(sent).toHaveLength(1);
  });

  it("says it was cut off when it had begun, and that it failed when it hadn't", async () => {
    script(streamed([{ content: "It starts" }], false));
    expect((await run()).out).toMatchObject({ status: "cut", text: "It starts" });
    script(streamed([], false));
    expect((await run()).out).toMatchObject({ status: "failed", text: "" });
    script(streamed([{ content: "" }]));
    expect((await run()).out).toMatchObject({ status: "failed", error: "it said nothing" });
  });

  it("gives up on a silence, and when nobody is there any more", async () => {
    const hang = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"message":{"content":"Well"}}\n')) }));
    script(hang);
    expect((await run({ silenceMs: 30 })).out).toMatchObject({ status: "cut", text: "Well" });
    script(hang);
    const left = new AbortController();
    setTimeout(() => left.abort(new Error("gone")), 20);
    expect((await run({ signal: left.signal })).out.status).toBe("cut");
  });

  it("never lets the key out, whatever the host says", async () => {
    script(new Response(`bad key ${KEY}`, { status: 401 }));
    const { out, heard } = await run();
    expect(JSON.stringify([out, heard])).not.toContain(KEY);
    script(new Response(`{"error":"key ${KEY} is over its limit"}\n`));
    expect(JSON.stringify((await run()).out)).not.toContain(KEY);
  });

  it("doesn't call anybody when nothing is set up", async () => {
    script();
    const { out } = await run({ config: { ...config, apiKey: "" } as AiConfig });
    expect(out.status).toBe("unconfigured");
    expect(sent).toHaveLength(0);
  });
});

describe("what the model can do", () => {
  it("asks Ollama, once", async () => {
    script(Response.json({ capabilities: ["completion", "tools", "vision"] }));
    expect(await modelCan(config)).toEqual({ name: "DeepSeek V4.1 Flash", picture: true, deep: false });
    await modelCan(config);
    expect(sent).toHaveLength(1);
  });
  it("goes by the name when it won't say, and asks again soon", async () => {
    script(new Response("", { status: 500 }), Response.json({ capabilities: ["completion"] }));
    expect(await modelCan(config, 1_000_000_000)).toMatchObject({ picture: true, deep: true });
    await modelCan(config, 1_000_000_000 + 60_000);
    expect(sent).toHaveLength(1);
    expect(await modelCan(config, 1_000_000_000 + 301_000)).toMatchObject({ picture: false, deep: false });
  });
  it("says a model's name the way people do", () => {
    expect(plainName("deepseek-v4.1-flash:1214-cloud")).toBe("DeepSeek V4.1 Flash");
    expect(plainName("library/gpt-oss:120b")).toBe("GPT OSS");
    expect(plainName("gemma3")).toBe("Gemma3");
  });
});
