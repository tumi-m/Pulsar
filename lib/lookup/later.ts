import { after } from "next/server";
import { Unanswered } from "../musicbrainz";

/**
 * What comes by `until`, and otherwise Unanswered: but the question goes on, and
 * its answer is kept (Next's cache) for whoever asks next.
 *
 * A question used to end with the wait for it. MusicBrainz takes five seconds
 * over everything Fela Kuti made, a megabyte of it, and a page waits half that:
 * it was asked again for every visitor, and never once answered.
 */
export function orLater<T>(asked: Promise<T>, until: number): Promise<T> {
  const over = asked.then(
    () => {},
    () => {}
  );
  try {
    // A server may stop the moment its answer is out, unless it is told that there is more.
    after(over);
  } catch {
    // Not in a request, such as the nightly job: nothing is going to stop it.
  }
  return new Promise<T>((answer, none) => {
    const timer = setTimeout(() => none(new Unanswered("It took too long for whoever asked")), Math.max(0, until - Date.now()));
    asked.then(answer, none).finally(() => clearTimeout(timer));
  });
}
