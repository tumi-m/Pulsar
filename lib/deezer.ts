/**
 * Deezer, asked no faster than it allows: fifty questions in five seconds, from
 * one address. Past that it answers with a 200 and a note that it is too busy,
 * which reads like an artist with no records. The nightly job asked hundreds at
 * once, went through every name it had in five seconds, and was told nothing
 * about any of them, every night, under a green tick.
 *
 * This is for asking a great deal. A visitor's one or two questions go straight
 * there (lib/lookup), and what is held back here is what leaves them room.
 */

/** Forty in five seconds once it is going, and ten to start with. */
const EACH = 125;
const BURST = 10;
/** Told it is too busy, everybody waits for the five seconds to be over. */
const HOLD = 5_000;
const AGAIN = 3;
/** And after a dropped connection, only whoever was on it. */
const PAUSE = 1_000;
const WAIT = 8_000;

/** When the next question may go. Kept a little in the past, which is the burst. */
let next = 0;
/** For the log: how it has gone since the last time somebody looked. */
let count = { asked: 0, refused: 0, late: 0, lost: 0 };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * What it says of `path`, by `until` (a time). Null when there is nothing there,
 * no time left, or no answer after asking four times. A dropped connection used
 * to be taken for the first of those: Deezer had never heard of Kate Bush.
 */
export async function deezer<T>(path: string, until: number): Promise<T | null> {
  for (let tries = 0; ; tries++) {
    const now = Date.now();
    const at = Math.max(next, now - (BURST - 1) * EACH);
    if (now >= until || at >= until) return void count.late++, null;
    next = at + EACH;
    if (at > now) await wait(at - now);
    count.asked++;
    let busy = false;
    try {
      const res = await fetch(`https://api.deezer.com/${path}`, {
        signal: AbortSignal.timeout(Math.max(1, Math.min(WAIT, until - Date.now()))),
        next: { revalidate: 300 },
      });
      busy = res.status === 429;
      if (res.status >= 500) throw new Error(`answered ${res.status}`);
      if (!busy && !res.ok) return null;
      const body = busy ? null : ((await res.json()) as (T & { error?: { code?: number } }) | null);
      if (body?.error?.code !== 4 && !busy) return body?.error ? null : body;
    } catch {
      if (tries >= AGAIN) return void count.lost++, null;
      await wait(Math.min(PAUSE, Math.max(0, until - Date.now())));
      continue;
    }
    count.refused++;
    if (tries >= AGAIN) return null;
    next = Math.max(next, Date.now() + HOLD);
  }
}

/** How it has gone, and start counting again. */
export function deezerCount(): typeof count {
  const was = count;
  count = { asked: 0, refused: 0, late: 0, lost: 0 };
  return was;
}

/** Tests only. */
export function _resetDeezer(): void {
  next = 0;
  deezerCount();
}
