import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { answer, sampleFacts, topicOf, topicsFor } from "@/lib/clips/answers";
import { flipClip, recordClip, type FlipSeed } from "@/lib/clips/feed";
import { CATALOG } from "@/lib/catalog";
import { SAMPLE_CATALOG } from "@/lib/samples-catalog";

/**
 * The chat on a clip. Its own chips are answered from what Pulsar holds, so
 * they have to be true and read like sentences for every record and every pair;
 * anything typed goes to a model, whose answer is checked before it is shown.
 */
const flips: FlipSeed[] = SAMPLE_CATALOG.map((s, i) => ({ ...s, at: i % 2 ? [8, 38] : undefined }));

describe("the answers Pulsar has itself", () => {
  it("reads as sentences for every pair and every topic", () => {
    for (const f of flips.slice(0, 120)) {
      const clip = flipClip(f);
      for (const { id } of topicsFor(clip)) {
        const { text } = answer(id, clip, CATALOG, flips);
        expect(text, `${f.title} ${id}`).toMatch(/[.!?”"]$/);
        expect(text, `${f.title} ${id}`).not.toMatch(/undefined|null|NaN|\s{2}|[a-z] It’s/);
      }
    }
  });
  it("reads as sentences for every record", () => {
    for (const r of CATALOG.slice(0, 150)) {
      const clip = recordClip(r);
      for (const { id } of topicsFor(clip)) {
        const { text } = answer(id, clip, CATALOG, flips);
        expect(text.length, r.title).toBeGreaterThan(10);
        expect(text, `${r.title} ${id}`).not.toMatch(/undefined|null|NaN|1900/);
      }
    }
  });
  it("gives a pair's two times, and only when both are known", () => {
    const [untimed, timed] = flips;
    expect(answer("about", flipClip(timed), CATALOG, flips).text).toContain("0:38");
    expect(answer("about", flipClip(timed), CATALOG, flips).text).toContain("0:08");
    expect(answer("about", flipClip(untimed), CATALOG, flips).text).not.toMatch(/\d:\d\d/);
  });
  it("offers more pairs like this pair, by other people, and never the same song", () => {
    for (const f of flips.slice(0, 60)) {
      const { records } = answer("like", flipClip(f), CATALOG, flips);
      expect(records.length).toBeGreaterThan(0);
      expect(records.map((r) => r.title)).not.toContain(f.title);
      expect(new Set(records.map((r) => r.artist.toLowerCase())).size).toBe(records.length);
    }
  });
  it("finds a record on either side of a sample", () => {
    const f = flips[0];
    expect(sampleFacts({ artist: f.artist, title: f.title }, flips).from.length).toBeGreaterThan(0);
    expect(sampleFacts({ artist: f.sourceArtist, title: f.sourceTitle }, flips).into.length).toBeGreaterThan(0);
  });
  it("hears what a question is after", () => {
    expect(topicOf("What did they sample?")).toBe("samples");
    expect(topicOf("anything similar?")).toBe("like");
    expect(topicOf("who made it")).toBe("about");
    expect(topicOf("hmm")).toBeNull();
  });
});

describe("how many in a row by ear", () => {
  beforeEach(() => vi.resetModules());
  it("counts a run, drops it on a miss and keeps the best", async () => {
    localStorage.clear();
    const { answered } = await import("@/components/clips/streak");
    answered(true);
    answered(true);
    expect(localStorage.getItem("pulsar_ear_best")).toBe("2");
    answered(false);
    answered(true);
    expect(localStorage.getItem("pulsar_ear_best")).toBe("2");
  });
});

describe("/api/record-chat", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
    vi.stubEnv("OLLAMA_API_KEY", "sk-clip-chat-key");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  const model = (content: string) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ message: { role: "assistant", content } })));
  const ask = async (over: object = {}) => {
    const { POST } = await import("@/app/api/record-chat/route");
    const res = await POST(
      new NextRequest("https://pulsar.example/api/record-chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.44" },
        body: JSON.stringify({ record: { artist: "Enya", title: "Boadicea", year: "1987" }, facts: ["It was sampled by the Fugees."], shelf: ["Orinoco Flow by Enya", "Ready or Not by Fugees"], messages: [{ role: "user", content: "Who sampled it?" }], ...over }),
      })
    );
    return { status: res.status, body: await res.json(), raw: res };
  };

  it("answers, and lets only real places on the shelf through", async () => {
    model('{"reply":"The Fugees did.","play":[1,1,7,-1,"0",0.5]}');
    const { body } = await ask();
    expect(body).toEqual({ reply: "The Fugees did.", play: [1] });
  });
  it("sends the facts and the question, clamped", async () => {
    const spy = model('{"reply":"Yes.","play":[]}');
    await ask({ facts: ["x".repeat(5000)], messages: Array.from({ length: 30 }, () => ({ role: "user", content: "y".repeat(5000) })) });
    const sent = JSON.parse(String(spy.mock.calls[0][1]?.body));
    expect(JSON.stringify(sent)).toContain("Boadicea");
    expect(sent.messages.filter((m: { role: string }) => m.role === "user")).toHaveLength(8);
    expect(JSON.stringify(sent).length).toBeLessThan(8000);
  });
  it("says why there is no answer, without an error and without the key", async () => {
    model("not json");
    const bad = await ask();
    expect(bad.status).toBe(200);
    expect(bad.body.reply).toBeNull();
    expect(JSON.stringify(bad.body)).not.toContain("sk-clip-chat-key");
    vi.resetModules();
    vi.stubEnv("OLLAMA_API_KEY", "");
    vi.stubEnv("OLLAMA_BASE_URL", "");
    vi.stubEnv("OLLAMA_MODEL", "");
    expect((await ask({ messages: [] })).body).toMatchObject({ reply: null, reason: "empty" });
  });
  it("stops a client that asks all day", async () => {
    model('{"reply":"Yes.","play":[]}');
    let last;
    for (let i = 0; i < 41; i++) last = await ask();
    expect(last!.body).toMatchObject({ reply: null, reason: "rate-limited" });
  });
});
