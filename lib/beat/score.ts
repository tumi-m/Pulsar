/** The beats of a preview, by its address: fetched, decoded and worked out once. */
import { analyse, mono, RATE, type Score } from "./analyse";

const KEEP = 8;
const kept = new Map<string, { score: Score | null; done: boolean }>();

/** Off the page's own audio path: this never makes a sound, or asks to. */
async function decode(bytes: ArrayBuffer): Promise<{ channels: Float32Array[]; rate: number }> {
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  // It resamples to the rate of whatever decodes it.
  const sound = await new Offline(1, 1, RATE).decodeAudioData(bytes);
  return { channels: Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c).slice()), rate: sound.sampleRate };
}

/**
 * On a thread of its own: it is a tenth of a second and more on a phone, just as
 * a song starts, which is just as somebody goes back to scrolling. Here, in
 * small pieces, if the browser won't give it one.
 */
function work(pcm: { channels: Float32Array[]; rate: number }): Promise<Score> {
  const here = () => analyse(mono(pcm.channels, pcm.rate));
  if (typeof Worker === "undefined") return here();
  return new Promise<Score>((done) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./worker.ts", import.meta.url));
    } catch {
      return done(here());
    }
    w.onmessage = (e: MessageEvent<Score>) => {
      w.terminate();
      done(e.data);
    };
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      done(here());
    };
    // Copied, not handed over: it may have to be done here after all.
    w.postMessage(pcm);
  });
}

async function load(url: string): Promise<Score | null> {
  // The player already has this file or is fetching it, so it is usually in the cache.
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) return null;
  const bytes = await res.arrayBuffer();
  // A preview is thirty seconds. Anything much longer isn't one.
  if (bytes.byteLength > 6_000_000) return null;
  return work(await decode(bytes));
}

/**
 * What is known about this sound so far: null while it is being worked out, and
 * for good if it can't be (offline, or a browser that won't decode it).
 */
export function scoreOf(url: string | null): Score | null {
  if (!url || typeof window === "undefined") return null;
  const had = kept.get(url);
  if (had) return had.score;
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  const entry: { score: Score | null; done: boolean } = { score: null, done: false };
  kept.set(url, entry);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
  if (nav.connection?.saveData) return null;
  load(url).then(
    (score) => {
      entry.score = score;
      entry.done = true;
    },
    () => (entry.done = true)
  );
  return null;
}
