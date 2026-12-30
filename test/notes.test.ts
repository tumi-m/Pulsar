import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL } from "@/lib/ai/config";
import { _resetMeter, refusal, refusedBy, soFar } from "@/lib/ai/meter";
import { factsOf, readNote, writeNote } from "@/lib/notes/note";

/** The notes desk, against a model that answers as the test says. */

const KEY = "sk-notes-test-key";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = any;

beforeEach(() => {
  _resetMeter();
  vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
  vi.stubEnv("OLLAMA_API_KEY", KEY);
  vi.stubEnv("OLLAMA_MODEL", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The catalogues and the encyclopedia, answering, with nothing on this one. */
const NOTHING_ON_IT = () => Response.json({ data: [], results: [], "release-groups": [] });
const isBook = (url: string) => /deezer|wikipedia|itunes\.apple|musicbrainz/.test(url);
const calls = (name: string, args: unknown) => Response.json({ message: { role: "assistant", content: "", tool_calls: [{ function: { name, arguments: args } }] }, prompt_eval_count: 900, eval_count: 60 });
const passes = () => calls("print", { ok: true });

/** The model's replies in turn; anything that isn't the model goes to `rest`. */
function model(replies: (Response | (() => Response))[], rest: (url: string) => Response = () => new Response("", { status: 404 })) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.endsWith("/api/chat")) return rest(url);
      sent.push(JSON.parse(String(init?.body)));
      const next = replies.shift();
      if (!next) throw new TypeError("fetch failed");
      return typeof next === "function" ? next() : next;
    })
  );
  return sent;
}

const record = { artist: "Nobody Real", title: "Made Up LP", type: "album" as const, genre: "Soul", release_date: "2026-12-18" };
const facts = { record, tracks: ["One", "Two"], cover: "Q09WRVI=" };

describe("a sleeve note", () => {
  it("is written from the cover and the songs, and read again before it is kept", async () => {
    const sent = model([calls("write_note", { knows: "artist", note: "A yellow door on the front and two songs behind it.", mood: "tender", sonics: ["Late Night", "x", "late night"] }), passes()]);
    const got = await writeNote(facts);
    expect(got).toEqual({ ok: true, value: { knows: "artist", note: "A yellow door on the front and two songs behind it.", mood: "tender", sonics: ["late night"] } });
    expect(sent[0].model).toBe(DEFAULT_MODEL);
    expect(sent[0].think).toBe(true);
    expect(sent[0].messages[1]).toMatchObject({ role: "user", images: ["Q09WRVI="] });
    expect(sent[0].messages[1].content).toContain("One; Two");
    expect(sent[1].messages[1].content).toContain("The note: A yellow door");
    expect(sent[1].messages[1].images).toBeUndefined();
  });

  it("sent back when it says how a record it doesn't know sounds", async () => {
    const sent = model([
      calls("write_note", { knows: "neither", note: "Warm synths under a cracked voice, and drums that arrive late." }),
      calls("write_note", { knows: "neither", note: "A photograph of somebody's kitchen, and a song named after each chair.", mood: "raw", sonics: ["loud"] }),
      passes(),
    ]);
    const got = await writeNote(facts);
    expect(JSON.stringify(sent[1].messages.at(-1))).toContain("You said you don't know this record");
    // Nothing for the search to find it by, either: that would be a guess.
    expect(got).toMatchObject({ ok: true, value: { mood: null, sonics: [] } });
  });

  it("loses what the second reading can't stand behind, or isn't kept at all", async () => {
    model([calls("write_note", { knows: "record", note: "Cut in one night in Memphis, and it feels like it." }), calls("print", { ok: false, wrong: "Memphis", fixed: "Late, close and a little worn at the edges." })]);
    expect(await writeNote(facts)).toMatchObject({ ok: true, value: { note: "Late, close and a little worn at the edges." } });
    model([calls("write_note", { knows: "record", note: "Cut in one night in Memphis." }), calls("print", { ok: false, fixed: "" })]);
    expect((await writeNote(facts)).ok).toBe(false);
    // Nobody there to read it again.
    model([calls("write_note", { knows: "record", note: "Late, close and a little worn at the edges." })]);
    expect((await writeNote(facts)).ok).toBe(false);
  });

  it("is still written by a model that can't see, or can't call tools", async () => {
    const blind = model([Response.json({ error: "this model does not support images" }, { status: 400 }), calls("write_note", { knows: "artist", note: "The quiet one of the three, by the look of the titles." }), passes()]);
    expect((await writeNote(facts)).ok).toBe(true);
    expect(blind[1].messages[1].images).toBeUndefined();
    const text = (o: unknown) => Response.json({ message: { role: "assistant", content: `Here you go:\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\`` } });
    model([text({ knows: "artist", note: "The quiet one of the three, by the look of the titles." }), text({ ok: true })]);
    expect((await writeNote(facts)).ok).toBe(true);
  });

  it("isn't allowed what every sleeve says", () => {
    for (const note of ["A genre-bending sonic journey through heartbreak.", "A testament to patience.", "Short.", "Fourteen songs, with titles in Spanish and French.", "A single, out at the end of December.", "x".repeat(200)]) expect(readNote({ knows: "record", note }).ok, note).toBe(false);
    expect(readNote({ knows: "record", note: "“Rain on a tin roof, played on a bass guitar.”" })).toMatchObject({ ok: true, value: { note: "Rain on a tin roof, played on a bass guitar." } });
    expect(readNote(null).ok).toBe(false);
  });

  it("can be left blank, which nobody needs to read again", async () => {
    const sent = model([calls("write_note", { knows: "neither", note: "" })]);
    expect(await writeNote(facts)).toMatchObject({ ok: true, value: { note: "" } });
    expect(sent).toHaveLength(1);
  });

  it("knows who sits near them, and what they made before", () => {
    const said = factsOf({ record, tracks: [], near: ["Somebody", "Someone"], before: [{ title: "First", year: "2021" }] });
    expect(said).toContain("People who play Nobody Real also play: Somebody, Someone.");
    expect(said).toContain("Nobody Real made before it: First (2021).");
  });

  it("isn't given a date nobody knows", () => {
    expect(factsOf({ record: { ...record, release_date: "1900-01-01" }, tracks: [] })).toBe('Nobody Real, "Made Up LP": an album, Soul.');
  });
});

describe("where an artist sits", () => {
  const deezer = (albums: unknown[]) =>
    model([], (url) => Response.json({ data: url.includes("/search/artist") ? [{ id: 7, name: "Nobody Real", nb_fan: 9 }] : url.includes("/related") ? [{ name: "Somebody" }] : albums }));
  const album = (title: string, release_date: string, record_type = "album") => ({ title, release_date, record_type, cover_xl: "https://c.example/a.jpg" });

  it("is only believed of the artist who made this record", async () => {
    const { placeOf } = await import("@/lib/notes/facts");
    deezer([album("Made Up LP", "2026-12-18"), album("Loosie", "2026-01-01", "single"), album("First", "2021-03-01"), album("Next", "2027-01-01")]);
    expect(await placeOf(record)).toEqual({ near: ["Somebody"], before: [{ title: "First", year: "2021" }, { title: "Loosie", year: "2026" }] });
    // Somebody else by the same name.
    deezer([album("Another Thing", "2020-01-01")]);
    expect(await placeOf(record)).toEqual({});
  });
});

describe("the notes desk", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, artist: `Artist ${i}`, title: `Title ${i}`, type: "single", genre: "Soul", release_date: "2026-12-18", artwork_url: i ? "https://elsewhere.example/a.jpg" : "https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg", tags: ["soul"], mood: null }));
  const archive = (waiting: unknown[], old: unknown[] = [], taken = new Set<string>()) => {
    const saved: { id: string; values: Record<string, unknown> }[] = [];
    vi.doMock("@/lib/supabase", () => ({
      supabaseAdmin: () => ({
        from: () => ({
          select: () => ({
            is: () => ({ order: () => ({ limit: async (n: number) => ({ data: waiting.slice(0, n), error: null }) }) }),
            like: () => ({ order: () => ({ limit: async () => ({ data: old, error: null }) }) }),
          }),
          update: (values: Record<string, unknown>) => ({
            eq: (_: string, id: string) => {
              const over = (was: object) => ({ select: async () => (saved.push({ id, values: { ...values, ...was } }), { data: taken.has(id) ? [] : [{ id }], error: null }) });
              return { is: () => over({}), eq: (_c: string, was: string) => over({ was }) };
            },
          }),
        }),
      }),
    }));
    return saved;
  };
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.doUnmock("@/lib/supabase"));

  it("doesn't count one that somebody else had written meanwhile", async () => {
    archive(rows(2), [], new Set(["r0"]));
    model(
      Array.from({ length: 4 }, () => () => calls("write_note", { knows: "artist", note: "The quiet one, by the look of the titles.", mood: "tender", sonics: ["late night"] })),
      (url) => (isBook(url) ? NOTHING_ON_IT() : new Response(""))
    );
    let i = 0;
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (async (u: string, init?: RequestInit) => (String(u).endsWith("/api/chat") && i++ % 2 ? passes() : real(u, init))) as typeof fetch);
    const { writeNotes } = await import("@/agent/notes");
    expect(await writeNotes({ limit: 2, minutes: 1, concurrency: 1 })).toEqual({ waiting: 2, written: 1, missed: 1 });
  });

  it("writes about the records with nothing on them, and adds to their tags", async () => {
    const saved = archive(rows(3));
    const asked: string[] = [];
    const sent = model(
      Array.from({ length: 6 }, () => () => calls("write_note", { knows: "artist", note: "The quiet one, by the look of the titles.", mood: "tender", sonics: ["late night"] })),
      (url) => (isBook(url) ? NOTHING_ON_IT() : (asked.push(url), new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } })))
    );
    // One at a time, so the readings come between the notes.
    let i = 0;
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (async (u: string, init?: RequestInit) => (String(u).endsWith("/api/chat") && i++ % 2 ? (sent.push(JSON.parse(String(init?.body))), passes()) : real(u, init))) as typeof fetch);
    const { writeNotes } = await import("@/agent/notes");
    expect(await writeNotes({ limit: 2, minutes: 1, concurrency: 1 })).toEqual({ waiting: 2, written: 2, missed: 0 });
    expect(saved.map((s) => s.id)).toEqual(["r0", "r1"]);
    expect(saved[0].values).toEqual({ curator_note: "The quiet one, by the look of the titles.", mood: "tender", tags: ["soul", "late night"] });
    // The cover only from where covers are kept, at a size worth reading.
    expect(asked).toEqual(["https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.jpg"]);
  });

  it("spends a quiet night on worn ones, and leaves the good and the unbetterable alone", async () => {
    const [a, b, c] = rows(3);
    const saved = archive([], [{ ...a, curator_note: "A mesmerizing sonic journey." }, { ...b, curator_note: "Songs for drying dishes to." }, { ...c, curator_note: "Three songs, all of them long." }]);
    const says = (title: string) => (title === "Title 0" ? "The quiet one, by the look of the titles." : "");
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
    vi.stubEnv("OLLAMA_API_KEY", "sk-notes-test");
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      if (!String(u).endsWith("/api/chat")) return NOTHING_ON_IT();
      const b = JSON.parse(String(init?.body));
      return b.tools[0].function.name === "print" ? passes() : calls("write_note", { knows: "artist", note: says(/Title \d/.exec(b.messages[1].content)![0]) });
    }));
    const { writeNotes } = await import("@/agent/notes");
    expect(await writeNotes({ limit: 5, minutes: 1, concurrency: 1 })).toEqual({ waiting: 2, written: 1, missed: 0 });
    expect(saved).toEqual([{ id: "r0", values: { curator_note: "The quiet one, by the look of the titles.", was: "A mesmerizing sonic journey." } }]);
  });

  it("stops asking when nobody is there", async () => {
    const saved = archive(rows(40));
    model([], NOTHING_ON_IT);
    const { writeNotes } = await import("@/agent/notes");
    const got = await writeNotes({ limit: 40, minutes: 1, concurrency: 2 });
    expect(got).toMatchObject({ written: 0, stopped: "no-model" });
    expect(got.missed).toBeLessThan(10);
    expect(saved).toEqual([]);
  });

  it("leaves a record for another night when the encyclopedia didn't answer", async () => {
    const saved = archive(rows(3));
    const sent = model([() => calls("write_note", { knows: "artist", note: "The quiet one, by the look of the titles." }), passes], (url) => (/wikipedia/.test(url) && !/Title\+1|Title%201/.test(url) ? new Response("", { status: 503 }) : NOTHING_ON_IT()));
    const { writeNotes } = await import("@/agent/notes");
    expect(await writeNotes({ limit: 3, minutes: 1, concurrency: 1 })).toEqual({ waiting: 3, written: 1, missed: 2 });
    expect(saved.map((s) => s.id)).toEqual(["r1"]);
    expect(sent).toHaveLength(2);
  });

  it("stops when nobody it looks things up in is answering", async () => {
    archive(rows(40));
    model([]);
    const { writeNotes } = await import("@/agent/notes");
    const got = await writeNotes({ limit: 40, minutes: 1, concurrency: 2 });
    expect(got).toMatchObject({ written: 0, stopped: "no-answers" });
    expect(got.missed).toBeLessThan(10);
  });

  it("ends quietly when two desks reach for the last one", async () => {
    archive(rows(3));
    model([]);
    const { writeNotes } = await import("@/agent/notes");
    expect(await writeNotes({ limit: 3, minutes: 1, concurrency: 2 })).toMatchObject({ waiting: 3, missed: 3 });
  });

  it("asks for nothing when told to write nothing", async () => {
    archive(rows(3));
    const sent = model([]);
    const { writeNotes } = await import("@/agent/notes");
    expect(await writeNotes({ limit: 0, minutes: 5 })).toEqual({ waiting: 0, written: 0, missed: 0 });
    expect(sent).toEqual([]);
  });
});

describe("the meter", () => {
  it("counts what is asked and what it cost", async () => {
    model([calls("write_note", { knows: "record", note: "Late, close and a little worn at the edges." }), passes()]);
    await writeNote(facts);
    expect(soFar()).toMatchObject({ requests: 2, read: 1800, written: 120 });
  });

  it("stops for the day at the limit, and starts again the next", () => {
    vi.stubEnv("AI_DAILY_REQUESTS", "2");
    const noon = Date.UTC(2026, 0, 1, 12);
    expect([refusal(noon), refusal(noon), refusal(noon)]).toEqual([null, null, expect.stringMatching(/used up/)]);
    expect(refusal(noon + 86_400_000)).toBeNull();
    vi.stubEnv("AI_DAILY_REQUESTS", "0");
    expect(refusal(noon)).toBeNull();
  });

  it("sends nothing once it has stopped, and says so as a refusal", async () => {
    vi.stubEnv("AI_DAILY_REQUESTS", "1");
    const sent = model([calls("write_note", { knows: "record", note: "Late, close and a little worn at the edges." })]);
    expect((await writeNote(facts)).ok).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("rests when the host says the allowance is gone, not when it is only busy", () => {
    const now = Date.UTC(2026, 0, 1, 12);
    refusedBy(429, "too many concurrent requests", now);
    expect(refusal(now)).toBeNull();
    refusedBy(429, "you have reached your weekly usage limit", now);
    expect(refusal(now + 60_000)).toMatch(/run out/);
    expect(refusal(now + 700_000)).toBeNull();
  });
});
