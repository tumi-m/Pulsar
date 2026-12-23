/**
 * Two places to ask, the better one first.
 *
 * The second used to be asked only once the first had finished, and a service
 * that hangs finishes when its time runs out: sixteen seconds of nothing before
 * the one that was working got its turn. Now a slow first has `patience` ms to
 * itself, then they both look and whichever finds something is the answer. A
 * first that answers in time, or fails at once, behaves as it always did.
 */
export async function either<T>(first: () => Promise<T | null>, second: () => Promise<T | null>, patience = 2_500): Promise<T | null> {
  const asked = first().catch(() => null);
  let t: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"slow">((r) => (t = setTimeout(() => r("slow"), patience)));
  const early = await Promise.race([asked, slow]);
  clearTimeout(t);
  if (early !== "slow") return early ?? second().catch(() => null);

  const other = second().catch(() => null);
  return new Promise((done) => {
    void asked.then((a) => a && done(a));
    void other.then((b) => b && done(b));
    void Promise.all([asked, other]).then(() => done(null));
  });
}

/** Nobody could be asked: not the same as there being nothing. */
export class Unanswered extends Error {
  constructor() {
    super("nobody answered");
  }
}

/**
 * `either`, for places that throw when they fail and give null when they looked
 * and have nothing. Null if one of them did look. Throws Unanswered if neither.
 */
export async function eitherOf<T>(first: () => Promise<T | null>, second: () => Promise<T | null>, patience?: number): Promise<T | null> {
  let answered = false;
  const heard = (ask: () => Promise<T | null>) => async () => {
    const got = await ask();
    answered = true;
    return got;
  };
  const found = await either(heard(first), heard(second), patience);
  if (!found && !answered) throw new Unanswered();
  return found;
}

/** The body of an answer, or it wasn't one. Deezer says it is too busy with a 200, and "no such thing" (800) the same way. */
export async function answerOf<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`answered ${res.status}`);
  const body = (await res.json()) as T & { error?: { code?: number } };
  if (typeof body?.error === "object" && body.error && body.error.code !== 800) throw new Error(`refused, ${body.error.code}`);
  return body;
}
