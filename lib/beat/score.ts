/** The beats of a preview, by its address: fetched, decoded and worked out once. */
import { analyse, RATE, type Score } from "./analyse";

const KEEP = 8;
const kept = new Map<string, { score: Score | null; done: boolean }>();

/** Off the page's own audio path: this never makes a sound, or asks to. */
async function decode(bytes: ArrayBuffer): Promise<Float32Array> {
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  // It resamples to the rate of whatever decodes it.
  const sound = await new Offline(1, 1, RATE).decodeAudioData(bytes);
  const out = new Float32Array(sound.length);
  for (let c = 0; c < sound.numberOfChannels; c++) {
    const ch = sound.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / sound.numberOfChannels;
  }
  if (Math.abs(sound.sampleRate - RATE) < 1) return out;
  // An old browser that kept the file's own rate.
  const k = sound.sampleRate / RATE;
  return Float32Array.from({ length: Math.floor(out.length / k) }, (_, i) => out[Math.floor(i * k)]);
}

async function load(url: string): Promise<Score | null> {
  // The player already has this file or is fetching it, so it is usually in the cache.
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) return null;
  const bytes = await res.arrayBuffer();
  // A preview is thirty seconds. Anything much longer isn't one.
  if (bytes.byteLength > 6_000_000) return null;
  return analyse(await decode(bytes));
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
