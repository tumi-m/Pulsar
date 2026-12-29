import type { Release } from "../types";
import type { DigAct, DigAsk, DigEnd, DigEvent, DigMessage, DigRecord, Slim } from "./types";

/**
 * One conversation with the Selector, on the page's side: it asks, reads the
 * answer as it comes, and falls back on the shelf when there is no answer.
 * It knows nothing of React; the panel and the clip chat both watch one.
 */

export interface Pick {
  release: Release;
  why?: string;
}
export interface PickSet {
  title?: string;
  picks: Pick[];
}
/** Something the Selector did, with the records it did it to. */
export interface Deed {
  act: Exclude<DigAct, { records: DigRecord[] }> | { kind: "play"; records: Release[] } | { kind: "station"; records: Release[] } | { kind: "crate"; name: string; records: Release[]; crateId?: string };
}
export interface Exchange {
  id: number;
  text: string;
  /** What was shown to it, as a `data:` address. */
  picture?: string;
  deep: boolean;
  steps: { id: string; text: string; state: "on" | "done" | "none" }[];
  thinking: boolean;
  reply: string;
  sets: PickSet[];
  next: string[];
  deeds: Deed[];
  /** Null while it is still going. "shelf": answered from here, without it. */
  how: DigEnd | "shelf" | "stopped" | null;
  /** Asking the same thing again might do better: it was cut off, stopped, or nobody came. */
  again?: boolean;
  lookups: number;
  ms: number;
}

const begun = (id: number, text: string, picture: string | undefined, deep: boolean): Exchange => ({ id, text, picture, deep, steps: [], thinking: false, reply: "", sets: [], next: [], deeds: [], how: null, lookups: 0, ms: 0 });

/** What one more line of an answer makes of it. */
export function hear(x: Exchange, e: DigEvent, find: (r: DigRecord) => Release | null): Exchange {
  switch (e.t) {
    case "thinking":
      return { ...x, thinking: true };
    case "text":
      return { ...x, thinking: false, reply: x.reply + e.d };
    case "aside":
      return { ...x, reply: "" };
    case "step": {
      const step = { id: e.id, text: e.text, state: e.state };
      const known = x.steps.some((s) => s.id === e.id);
      return { ...x, thinking: false, steps: known ? x.steps.map((s) => (s.id === e.id ? step : s)) : [...x.steps, step] };
    }
    case "records": {
      const seen = new Set<string>();
      const picks = e.records.flatMap((r) => {
        const release = find(r);
        return release && !seen.has(release.id) && seen.add(release.id) ? [{ release, ...(r.why ? { why: r.why } : {}) }] : [];
      });
      if (!picks.length) return x;
      return { ...x, thinking: false, sets: [...x.sets, { ...(e.title ? { title: e.title } : {}), picks }].slice(-3), next: e.next ?? x.next };
    }
    case "do": {
      if (e.act.kind === "open") return { ...x, deeds: [...x.deeds, { act: e.act }] };
      const records = e.act.records.flatMap((r) => find(r) ?? []);
      if (!records.length) return x;
      return { ...x, deeds: [...x.deeds, { act: e.act.kind === "crate" ? { kind: "crate", name: e.act.name, records } : { kind: e.act.kind, records } }] };
    }
    case "end":
      return { ...x, thinking: false, how: e.how, lookups: e.lookups ?? 0, ms: e.ms ?? 0, steps: x.steps.map((s) => (s.state === "on" ? { ...s, state: "none" } : s)) };
  }
}

/** The server says something at least every eight seconds, if only a blank line. This long without is nobody there. */
export const SILENCE_MS = 25_000;

/** The lines of a streamed answer, each as an event. `heard` is told of every sound, blank lines too. */
export async function* eventsOf(body: ReadableStream<Uint8Array>, heard: () => void = () => {}): AsyncGenerator<DigEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  const read = (line: string): DigEvent | null => {
    try {
      const e: unknown = JSON.parse(line);
      return typeof e === "object" && e !== null && "t" in e ? (e as DigEvent) : null;
    } catch {
      return null;
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    heard();
    const parts = (rest + (done ? decoder.decode() : decoder.decode(value, { stream: true }))).split("\n");
    rest = done ? "" : parts.pop()!;
    for (const line of parts) {
      const e = line.trim() ? read(line) : null;
      if (e) yield e;
    }
    if (done) return;
  }
}

export const slim = (r: Release): Slim => {
  const year = r.release_date?.slice(0, 4);
  return { id: r.id, artist: r.artist, title: r.title, ...(year && year !== "1900" ? { year } : {}), ...(r.genre ? { genre: r.genre } : {}) };
};

/** What was said so far, as the model is told it. The last six exchanges. */
export function history(all: readonly Exchange[]): DigMessage[] {
  return all.slice(-6).flatMap((x): DigMessage[] => {
    const records = [...x.sets.flatMap((s) => s.picks.map((p) => p.release)), ...x.deeds.flatMap((d) => ("records" in d.act ? d.act.records : []))].slice(0, 24).map(slim);
    const asked: DigMessage = { role: "user", content: x.text || (x.picture ? "(A picture.)" : "") };
    return x.reply || records.length ? [asked, { role: "assistant", content: x.reply, ...(records.length ? { records } : {}) }] : [asked];
  });
}

export interface TalkOptions {
  /** Who is asking, and what is in front of them, gathered as the question is asked. */
  context: () => Partial<DigAsk>;
  /** The page's own record for one the server names, or null. */
  find: (r: DigRecord) => Release | null;
  /** Do what it asked for. A crate gives back its id, so it can be undone. */
  act: (deed: Deed) => string | void;
  /** Answer from the shelf, and why it has to. */
  fallback: (question: string, before: readonly Exchange[], why: { how: DigEnd; picture: boolean }) => Promise<ShelfAnswer>;
  fetch?: typeof fetch;
}
export interface ShelfAnswer {
  reply: string;
  sets: PickSet[];
  next?: string[];
}

let count = 0;

export class Talk {
  private all: Exchange[] = [];
  private watching = new Set<() => void>();
  private going: AbortController | null = null;
  private frame: ReturnType<typeof setTimeout> | null = null;
  constructor(
    public options: TalkOptions,
    kept: Exchange[] = []
  ) {
    this.all = kept.map((x) => ({ ...x, id: ++count }));
  }

  get exchanges(): readonly Exchange[] {
    return this.all;
  }
  get busy(): boolean {
    return this.going !== null;
  }
  readonly watch = (fn: () => void) => {
    this.watching.add(fn);
    return () => void this.watching.delete(fn);
  };
  readonly read = () => this.all;

  /** Words come faster than anybody reads: they are drawn a frame at a time. */
  private tell(now: boolean) {
    const go = () => {
      this.frame = null;
      this.watching.forEach((fn) => fn());
    };
    if (now) {
      if (this.frame) clearTimeout(this.frame);
      go();
    } else this.frame ??= setTimeout(go, 32);
  }
  private set(id: number, next: (x: Exchange) => Exchange, now = true) {
    this.all = this.all.map((x) => (x.id === id ? next(x) : x));
    this.tell(now);
  }

  /** Something the page can answer by itself, put in the conversation as if it had been asked. */
  put(text: string, own: ShelfAnswer) {
    if (this.going) return;
    this.all = [...this.all, { ...begun(++count, text, undefined, false), reply: own.reply, sets: own.sets, next: own.next ?? [], how: "shelf" as const }].slice(-30);
    this.tell(true);
  }
  stop() {
    this.going?.abort();
  }
  reset() {
    this.stop();
    this.all = [];
    this.tell(true);
  }
  /** The last question once more, in place of what came of it. */
  async again(): Promise<void> {
    const x = this.all.at(-1);
    if (this.going || !x) return;
    this.all = this.all.slice(0, -1);
    await this.ask(x.text, { picture: x.picture, deep: x.deep });
  }
  /** A crate it made was taken back. */
  undo(id: number, deed: Deed) {
    this.set(id, (x) => ({ ...x, deeds: x.deeds.filter((d) => d !== deed) }));
  }

  async ask(text: string, o: { picture?: string; deep?: boolean } = {}): Promise<void> {
    const said = text.trim();
    if (this.going || (!said && !o.picture)) return;
    const mine = (this.going = new AbortController());
    const before = this.all;
    const id = ++count;
    this.all = [...before, begun(id, said, o.picture, o.deep ?? false)].slice(-30);
    this.tell(true);

    const body: DigAsk = {
      ...this.options.context(),
      messages: [...history(before), { role: "user", content: said }],
      ...(o.picture ? { picture: o.picture.slice(o.picture.indexOf(",") + 1) } : {}),
      ...(o.deep ? { deep: true } : {}),
    };
    let how: DigEnd = "failed";
    let silent = false;
    let bell: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(bell);
      bell = setTimeout(() => {
        silent = true;
        mine.abort();
      }, SILENCE_MS);
    };
    heard();
    try {
      const res = await (this.options.fetch ?? fetch)("/api/dig", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mine.signal });
      if (!res.body) throw new Error("no answer");
      for await (const e of eventsOf(res.body, heard)) {
        if (mine.signal.aborted) break;
        if (e.t === "end") how = e.how;
        const had = this.deeds(id).length;
        this.set(id, (x) => hear(x, e, this.options.find), e.t !== "text");
        if (this.deeds(id).length > had) this.perform(id);
        if (e.t === "end") break;
      }
    } catch {
      /* the end below says so */
    }
    clearTimeout(bell);

    const now = this.all.find((x) => x.id === id);
    const got = Boolean(now && (now.reply.trim() || now.sets.length || now.deeds.length));
    if (mine.signal.aborted && !silent) this.set(id, (x) => ({ ...x, thinking: false, how: "stopped", again: true, steps: x.steps.filter((s) => s.state !== "on") }));
    else if (!got) {
      const own = await this.options.fallback(said, before, { how, picture: Boolean(o.picture) }).catch(() => null);
      this.set(id, (x) => ({ ...x, ...(own ?? { reply: "Nothing came back. Try again in a moment." }), next: own?.next ?? [], thinking: false, how: own ? "shelf" : "failed", again: how !== "off" }));
    } else if (now!.how === null || now!.how === "cut") this.set(id, (x) => ({ ...x, thinking: false, how: "cut", again: true }));
    if (this.going === mine) this.going = null;
    this.tell(true);
  }

  private deeds(id: number): Deed[] {
    return this.all.find((x) => x.id === id)?.deeds ?? [];
  }
  /** The deed just heard, done as it is heard. */
  private perform(id: number) {
    const deed = this.deeds(id).at(-1)!;
    const crateId = this.options.act(deed);
    if (!crateId || deed.act.kind !== "crate") return;
    const act = { ...deed.act, crateId };
    this.set(id, (x) => ({ ...x, deeds: x.deeds.map((d) => (d === deed ? { act } : d)) }));
  }
}
