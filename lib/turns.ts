/**
 * Whose turn it is.
 *
 * Everybody on the site shares what it asks of others: one question a second to
 * MusicBrainz, three requests at a time to the model. First come, first served
 * let one person with twenty questions stand twenty times in front of everybody
 * else. Here a turn goes to whoever has gone longest without one, counted from
 * when they came: a visitor with one question waits for one turn of each of the
 * others who were there before them, and nobody who comes later goes in front.
 *
 * A turn that won't come in time is refused at once, and not after the wait.
 * Each server has lines of its own. Server-only.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export const CROWDED = "There is a queue";
/** There is no turn to be had in time, which is our doing and not theirs. */
export class Crowded extends Error {
  constructor() {
    super(CROWDED);
  }
}

/** One of each for the whole server: Next gives the start-up file, and may give each route, a copy of a module to itself. */
export function shared<T>(name: string, make: () => T): T {
  const all = globalThis as { [k: symbol]: unknown };
  return (all[Symbol.for(`pulsar.${name}`)] ??= make()) as T;
}

/* ---- who ---------------------------------------------------------------- */

interface Asker {
  who: string;
  /** It has had a turn at the model already: what is half done is finished first. */
  begun: boolean;
  /** Turns it has had in each line. */
  had: Map<object, number>;
}
const asking = shared("asking", () => new AsyncLocalStorage<Asker>());

/** Said once in each request, by whatever counts them (lib/rate-limit). It holds for everything the request goes on to do. */
export const nowServing = (who: string): void => asking.enterWith({ who, begun: false, had: new Map() });
/** A page being made in the background is nobody's, and all of those are one visitor. */
const asker = (): Asker => asking.getStore() ?? { who: "", begun: false, had: new Map() };

/** For telling one visitor's trouble from everybody's. */
export const visitor = (): string => asker().who;

/** Who had a turn when, the longest ago first. */
class Turns {
  private last = new Map<string, number>();
  /** Turns given out so far. */
  n = 0;
  had(who: string): void {
    this.last.delete(who);
    this.last.set(who, ++this.n);
    if (this.last.size > 5_000) this.last.delete(this.last.keys().next().value!);
  }
  /** Since when they have gone without, having come at `came`. */
  since = (who: string, came: number): number => Math.max(this.last.get(who) ?? 0, came);
}

/** The first of the least. */
const least = <T>(list: readonly T[], of: (x: T) => number): T => list.reduce((a, b) => (of(b) < of(a) ? b : a));

/* ---- so many a second ---------------------------------------------------- */

/**
 * An album is two or three questions, one after the other. Sent to the back after
 * the first, on a busy day none of them was ever finished. So these few come
 * before what hasn't begun, and no more than these: a family tree is forty. Nor
 * does anybody see one visitor go by more often than that, for all they have begun.
 */
const FINISH = 3;

interface Waiting {
  who: string;
  /** One of the few that finish what was begun. */
  on: boolean;
  /** Who has gone while it waited, and how often. */
  gone: Map<string, number>;
  came: number;
  by: number;
  go: () => void;
  no: (why: unknown) => void;
}

/** A clock that only goes forward. The other one is put right now and then, and a line that went by it could stand still for as long as it was wrong. */
const clock = () => performance.now();

/** `burst` at once, and after that one every `each` ms. */
export class Line {
  /** When the next may go. Kept a little in the past, which is the burst. */
  private next = -Infinity;
  private waiting: Waiting[] = [];
  private turns = new Turns();
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly burst: number,
    private readonly each: number
  ) {}

  /** Settles when it is their turn. Throws Crowded, at once if it can tell, when that isn't before `until` (a time of day). */
  async turn(until: number, signal?: AbortSignal | null): Promise<void> {
    signal?.throwIfAborted();
    const me = asker();
    const { who } = me;
    const had = me.had.get(this) ?? 0;
    const on = had > 0 && had < FINISH;
    const now = clock();
    const by = now + (until - Date.now());
    const at = this.at(now);
    if (at <= now && !this.waiting.length) {
      this.next = at + this.each;
      this.turns.had(who);
      me.had.set(this, had + 1);
      return;
    }
    const theirs = new Map<string, number>();
    const first = new Map<string, number>();
    for (const w of this.waiting)
      if (w.on === on) theirs.set(w.who, (theirs.get(w.who) ?? 0) + 1);
      else if (w.on) first.set(w.who, Math.min(FINISH, (first.get(w.who) ?? 0) + 1));
    const mine = theirs.get(who) ?? 0;
    let ahead = [...first.values()].reduce((a, b) => a + b, mine);
    for (const [other, n] of theirs) if (other !== who) ahead += Math.min(n, mine + 1);
    if (Math.max(at, now) + ahead * this.each >= by) throw new Crowded();
    await new Promise<void>((go, no) => {
      const w: Waiting = { who, on, gone: new Map(), came: this.turns.n, by, go, no };
      const left = () => {
        this.waiting = this.waiting.filter((x) => x !== w);
        no(signal!.reason);
      };
      signal?.addEventListener("abort", left, { once: true });
      w.go = () => (signal?.removeEventListener("abort", left), me.had.set(this, had + 1), go());
      this.waiting.push(w);
      this.pump();
    });
  }

  /** They said it was too fast: nobody goes for so long. */
  hold(ms: number): void {
    this.next = Math.max(this.next, clock() + ms);
  }

  private at = (now: number) => Math.max(this.next, now - (this.burst - 1) * this.each);

  private first(): Waiting {
    const longest = (list: Waiting[]) => least(list, (x) => this.turns.since(x.who, x.came));
    const begin = this.waiting.filter((x) => !x.on);
    if (!begin.length) return longest(this.waiting);
    const next = longest(begin);
    const finish = this.waiting.filter((x) => x.on && (next.gone.get(x.who) ?? 0) < FINISH);
    return finish.length ? longest(finish) : next;
  }

  private pump = (): void => {
    clearTimeout(this.timer);
    for (;;) {
      const now = clock();
      const late = this.waiting.filter((w) => w.by <= now);
      this.waiting = this.waiting.filter((w) => w.by > now);
      late.forEach((w) => w.no(new Crowded()));
      if (!this.waiting.length) return;
      const at = this.at(now);
      if (at > now) return void (this.timer = setTimeout(this.pump, at - now));
      this.next = at + this.each;
      const w = this.first();
      this.waiting.splice(this.waiting.indexOf(w), 1);
      for (const x of this.waiting) x.gone.set(w.who, (x.gone.get(w.who) ?? 0) + 1);
      this.turns.had(w.who);
      w.go();
    }
  };
}

/* ---- so many at once ----------------------------------------------------- */

export interface Room {
  /** In all, and of one visitor's. */
  atOnce: number;
  each: number;
  /** Waiting, in all and of one visitor's. Past that there is no use in waiting. */
  queue: number;
  queueEach: number;
  /** How long to wait: to begin, and to go on with what has begun. */
  begin: number;
  goOn: number;
}

interface Next {
  asker: Asker;
  came: number;
  go: (done: () => void) => void;
}

export class Desk {
  private busy = new Map<string, number>();
  private waiting: Next[] = [];
  private turns = new Turns();
  constructor(private readonly room: Room) {}

  /** A turn, and what to call when it is over. Throws Crowded, or whatever `signal` was stopped for. */
  async turn(signal?: AbortSignal | null): Promise<() => void> {
    signal?.throwIfAborted();
    const me = asker();
    const { begun } = me;
    return new Promise((resolve, no) => {
      const next: Next = {
        asker: me,
        came: this.turns.n,
        go: (done) => {
          leave();
          me.begun = true;
          resolve(done);
        },
      };
      const leave = () => {
        clearTimeout(tired);
        signal?.removeEventListener("abort", gone);
        this.waiting = this.waiting.filter((w) => w !== next);
      };
      const gone = () => (leave(), no(signal!.reason));
      const full = () => (leave(), no(new Crowded()));
      const tired = setTimeout(full, begun ? this.room.goOn : this.room.begin);
      signal?.addEventListener("abort", gone, { once: true });
      this.waiting.push(next);
      this.pump();
      if (begun || !this.waiting.includes(next)) return;
      if (this.waiting.length > this.room.queue || this.waiting.filter((w) => w.asker.who === me.who).length > this.room.queueEach) full();
    });
  }

  private at = (who: string) => this.busy.get(who) ?? 0;

  private pump(): void {
    for (;;) {
      if ([...this.busy.values()].reduce((a, b) => a + b, 0) >= this.room.atOnce) return;
      const may = this.waiting.filter((w) => this.at(w.asker.who) < this.room.each);
      if (!may.length) return;
      const begun = may.filter((w) => w.asker.begun);
      // Whoever has nothing going before whoever has something, and then as in a line.
      const from = begun.length ? begun : may;
      const fewest = Math.min(...from.map((w) => this.at(w.asker.who)));
      const { asker: who, go } = least(from.filter((w) => this.at(w.asker.who) === fewest), (w) => this.turns.since(w.asker.who, w.came));
      this.busy.set(who.who, this.at(who.who) + 1);
      this.turns.had(who.who);
      let over = false;
      go(() => {
        if (over) return;
        over = true;
        const left = this.at(who.who) - 1;
        if (left) this.busy.set(who.who, left);
        else this.busy.delete(who.who);
        this.pump();
      });
    }
  }
}
