/**
 * What the model is being asked for, and when to stop.
 *
 * The plan behind the key has an allowance, and an account can be set to buy
 * more by itself when it runs out. So every request is counted here, by the one
 * server that makes it: past AI_DAILY_REQUESTS in a day the model is "off" until
 * the next, and everything falls back the way it does when there is no model.
 * When the host itself says the allowance is gone, nobody is kept waiting on it
 * for the next ten minutes.
 *
 * Each server keeps its own count, so that is a brake, not an exact bill. The
 * host has the bill. It is asked every few minutes how much of the plan is left,
 * and with the last few per cent of either window to go nothing more is sent
 * until it comes back: nobody's card pays for a station. AI_SPEND_CREDITS=1 lets
 * it go on into what has been bought.
 */
import { Desk, shared, visitor } from "../turns";
import { planLeft, type Left } from "./allowance";

/** Requests in a UTC day, per server. AI_DAILY_REQUESTS overrides it; 0 is no limit. */
const DEFAULT_DAILY = 3_000;
const REST_MS = 600_000;
/** Per cent of a window that is never used: what is on its way when it is noticed still has to be paid for. */
const RESERVE = 3;
const ASK_EVERY_MS = 300_000;

export interface Meter {
  day: string;
  requests: number;
  /** Tokens read and written, as the host counts them. */
  read: number;
  written: number;
}

const today = (now: number) => new Date(now).toISOString().slice(0, 10);
let meter: Meter = { day: "", requests: 0, read: 0, written: 0 };
let restUntil = 0;
let quietUntil = 0;
/** Who asked, of the requests in a row that nothing at all came back from. */
let unheard: string[] = [];
/** Whom it is quiet for. Null for everybody: more than one of them has been met with silence. */
let quietFor: string | null = null;

const roll = (now: number) => {
  const day = today(now);
  if (meter.day !== day) meter = { day, requests: 0, read: 0, written: 0 };
};

function daily(): number {
  const set = (process.env.AI_DAILY_REQUESTS ?? "").trim();
  const n = set === "" ? NaN : Number(set);
  return Number.isFinite(n) && n >= 0 ? (n === 0 ? Infinity : n) : DEFAULT_DAILY;
}

/** What the host says is left. Too little, and nothing is sent until the window comes back. */
export function planSays(left: Left | null, now = Date.now()): void {
  if (!left || Math.min(left.session, left.weekly) > RESERVE || process.env.AI_SPEND_CREDITS?.trim() === "1") return;
  // Asked again before long all the same: a plan can be changed in the meantime.
  restUntil = Math.max(restUntil, now + REST_MS, Math.min(left.back, now + 6 * REST_MS));
}

/** Why the model can't be asked just now, or null. Counts the request when it can. */
export function refusal(now = Date.now()): string | null {
  roll(now);
  // Alongside, so nobody waits for it: the few requests sent meanwhile are what the reserve is for.
  void planLeft(ASK_EVERY_MS).then((left) => planSays(left));
  if (now < restUntil) return "the model's allowance has run out for now";
  const theirs = quietFor === null || quietFor === visitor();
  if (now < quietUntil && theirs) return "the model isn't answering";
  if (unheard.length >= GONE_AFTER && theirs) quietUntil = now + GONE_MS;
  if (meter.requests >= daily()) return "today's allowance of model requests is used up";
  meter.requests++;
  return null;
}

/** So many in a row, and it is taken to have gone, for so long. */
const GONE_AFTER = 3;
const GONE_MS = 60_000;

/**
 * It took a question and never said a word. One is bad luck. After three in a
 * row the next visitor isn't made to wait as long to find out the same: they get
 * what there is without a model at once, and one request a minute goes to see.
 * When all three were one visitor's it is only that visitor who is told so: it
 * may be what they ask, and it was a way to turn the model off for everybody.
 * A nightly job has nobody waiting, and would rather try. `who`: noted when it was asked.
 */
export function unanswered(who: string, now = Date.now()): void {
  if (!process.env.NEXT_RUNTIME || unheard.push(who) < GONE_AFTER) return;
  unheard = unheard.slice(-10);
  const all = new Set(unheard).size > 1;
  if (unheard.length === GONE_AFTER) console.error("[model] three questions in a row, and not a word: it is left alone for a minute at a time");
  quietUntil = now + GONE_MS;
  quietFor = all ? null : unheard[0];
}
/** Anything at all came back, a refusal included. */
export function answered(): void {
  unheard = [];
  quietUntil = 0;
}

/** An answer's own count of what it cost: the last line of a stream, or the whole body. */
export function spent(body: unknown): void {
  if (typeof body !== "object" || body === null) return;
  const b = body as Record<string, unknown>;
  if (typeof b.prompt_eval_count === "number") meter.read += b.prompt_eval_count;
  if (typeof b.eval_count === "number") meter.written += b.eval_count;
}

/** It says "too many at once", and in the same breath how to buy more. */
const AT_ONCE = /concurren|at once|at a time|simultaneous|in parallel|too many requests/i;
/** The host's own refusal. Only one about the allowance is worth resting for: "too many at once" passes in a moment. */
export function refusedBy(status: number, detail: string, now = Date.now()): void {
  if (status === 402 || (status === 429 && !AT_ONCE.test(detail) && /usage|quota|allowance|credit|weekly|session limit|upgrade/i.test(detail))) restUntil = now + REST_MS;
}

/**
 * The host runs three requests at a time for us, and one more waits there with
 * nobody told how long. So they wait here: two of any one visitor's at a time,
 * and what has been begun before what hasn't. A nightly job sees to its own
 * numbers, and takes no turn.
 */
const desk = shared("desk", () => new Desk({ atOnce: 3, each: 2, queue: 24, queueEach: 4, begin: 15_000, goOn: 30_000 }));
const FREE = () => {};
/** A turn at the model, and what to call when it is over. Throws Crowded. */
export const turn = (signal?: AbortSignal): Promise<() => void> => (process.env.NEXT_RUNTIME ? desk.turn(signal) : Promise.resolve(FREE));

export const soFar = (): Readonly<Meter> => ({ ...meter });

/** Tests only. */
export function _resetMeter(): void {
  meter = { day: "", requests: 0, read: 0, written: 0 };
  restUntil = quietUntil = 0;
  unheard = [];
  quietFor = null;
}
