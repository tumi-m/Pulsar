import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _forgetModel, modelCan } from "@/lib/ai/can";
import { DEFAULT_MODEL, _forgetGone, aiConfig, modelName } from "@/lib/ai/config";
import { converse } from "@/lib/ai/converse";
import { _resetMeter } from "@/lib/ai/meter";
import { chatJSON } from "@/lib/ai/ollama";

/**
 * Ollama Cloud took deepseek-v4-flash away while OLLAMA_MODEL still named it,
 * and the Selector told everybody it couldn't be reached. Here the host has the
 * models in `has`, and refuses the rest the way it does.
 */
let has: string[];
let refusal: number;
let asked: string[];

const set = (model: string, base = "https://ollama.com") => {
  vi.stubEnv("OLLAMA_BASE_URL", base);
  vi.stubEnv("OLLAMA_API_KEY", "k");
  vi.stubEnv("OLLAMA_MODEL", model);
};
const CURRENT = "deepseek-v4.1-flash:1214";

beforeEach(() => {
  has = [CURRENT, "deepseek-v4.1-flash"];
  refusal = 410;
  asked = [];
  _forgetGone();
  _forgetModel();
  _resetMeter();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/balance") return new Response("{}", { status: 404 });
    const { model, stream } = JSON.parse(String(init?.body)) as { model: string; stream?: boolean };
    asked.push(`${path.slice(5)} ${model}`);
    if (!has.includes(model)) return new Response(JSON.stringify({ error: `model "${model}" was retired` }), { status: refusal });
    if (path === "/api/show") return Response.json({ capabilities: ["completion", "tools", "thinking", "vision"] });
    const said = { message: { role: "assistant", content: stream ? "Hello." : '{"ok":true}' }, done: true };
    return new Response(`${JSON.stringify(said)}\n`);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const talk = () => converse({ messages: [{ role: "user", content: "hi" }], tools: [], onEvent: () => {} });

describe("a model its host has retired", () => {
  it.each(["deepseek-v4-flash", "deepseek-v4-flash:cloud", "deepseek-v4-flash-cloud", "deepseek-v4-flash:0731-cloud"])("%s is never asked for: the current one is", async (name) => {
    set(name);
    expect(aiConfig().model).toBe(DEFAULT_MODEL);
    expect(await talk()).toMatchObject({ status: "answered", text: "Hello." });
    expect(await modelCan()).toMatchObject({ name: "DeepSeek V4.1 Flash", picture: true, deep: true });
    expect(asked).toEqual([`chat ${CURRENT}`, `show ${CURRENT}`]);
  });

  it.each([404, 410])("one nobody knew about is found out by its %i, once", async (status) => {
    refusal = status;
    set("some-model:cloud");
    expect(await talk()).toMatchObject({ status: "answered" });
    expect(asked).toEqual(["chat some-model", `chat ${CURRENT}`]);
    expect(await chatJSON({ system: "s", user: "u" })).toMatchObject({ ok: true });
    expect(asked.slice(2)).toEqual([`chat ${CURRENT}`]);
    expect(modelName(aiConfig())).toBe(CURRENT);
  });

  it("the header names the one that answers, not the one that was set", async () => {
    set("some-model:cloud");
    expect(await modelCan()).toMatchObject({ name: "DeepSeek V4.1 Flash" });
    await modelCan();
    expect(asked).toEqual(["show some-model", `show ${CURRENT}`]);
  });

  it("when this build of the default goes too, the one with no date in its name answers", async () => {
    has = ["deepseek-v4.1-flash"];
    set("");
    expect(await talk()).toMatchObject({ status: "answered" });
    await talk();
    expect(asked).toEqual([`chat ${CURRENT}`, "chat deepseek-v4.1-flash", "chat deepseek-v4.1-flash"]);
  });

  it("a host with none of them has something else wrong with it, and nothing is given up on", async () => {
    has = [];
    set("some-model:cloud");
    expect(await talk()).toMatchObject({ status: "failed" });
    expect(aiConfig().model).toBe("some-model:cloud");
    has = ["some-model"];
    expect(await talk()).toMatchObject({ status: "answered" });
  });

  it("two questions at once are both answered", async () => {
    set("some-model:cloud");
    expect((await Promise.all([talk(), talk()])).map((r) => r.status)).toEqual(["answered", "answered"]);
  });

  it("a model that is there is left alone, and so is somebody's own Ollama", async () => {
    has.push("gpt-oss:120b");
    set("gpt-oss:120b-cloud");
    await talk();
    set("not-pulled", "http://localhost:11434");
    expect(await talk()).toMatchObject({ status: "failed" });
    expect(asked).toEqual(["chat gpt-oss:120b", "chat not-pulled"]);
    set("deepseek-v4.1-flash:cloud");
    expect(aiConfig().model).toBe("deepseek-v4.1-flash:cloud");
  });
});
