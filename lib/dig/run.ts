import { modelName, aiConfig } from "../ai/config";
import { converse } from "../ai/converse";
import { withoutAddresses } from "../ai/printable";
import { fold } from "../match";
import { messagesFor } from "./prompt";
import { Numbers, theShop } from "./shop";
import { digTools } from "./tools";
import type { DigAsk, DigEnd, DigEvent, DigRecord } from "./types";

/** Records an answer named and didn't show, in the order it named them. */
export function namedIn(text: string): DigRecord[] {
  const said = ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const at = (name: string) => {
    const words = fold(name).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return words.length > 2 ? said.indexOf(` ${words} `) : -1;
  };
  return [...theShop().byNumber.values()]
    .map((release) => ({ release, i: at(release.artist) < 0 ? -1 : at(release.title) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i)
    .slice(0, 8)
    .map(({ release }) => ({ release }));
}

/** One question answered, told as it happens. Never throws. */
export async function dig(ask: DigAsk, tell: (e: DigEvent) => void, signal?: AbortSignal): Promise<void> {
  const from = Date.now();
  const numbers = new Numbers();
  let shown = false;
  // A crate somebody else shared, a title or an article may try to have it send
  // people somewhere. It has no reason of its own to give an address.
  const words = withoutAddresses((d) => tell({ t: "text", d }));
  const say = (e: DigEvent) => {
    if (e.t === "records" || e.t === "do") shown = true;
    if (e.t === "aside") words.drop();
    else words.flush();
    tell(e);
  };
  const cfg = aiConfig();
  const out = await converse({
    messages: messagesFor(ask, numbers),
    tools: digTools(numbers, say, ask.deep),
    think: ask.deep,
    maxRounds: ask.deep ? 9 : 6,
    maxLookups: ask.deep || ask.picture ? 36 : 20,
    // Most of an answer is looking things up. Called in at this point it has time to
    // finish; cut off at the deadline it has nothing to show, and reads as "can't be reached".
    lookForMs: ask.deep ? 70_000 : 22_000,
    deadlineMs: ask.deep ? 110_000 : 90_000,
    silenceMs: ask.deep ? 45_000 : 25_000,
    temperature: 0.7,
    signal,
    config: cfg,
    onEvent: (e) => {
      if (e.type === "text") words.push(e.text);
      else if (e.type === "thinking") say({ t: "thinking" });
      else if (e.type === "aside") say({ t: "aside" });
      else say({ t: "step", id: e.id, text: e.text, state: e.state });
    },
  });
  if (!shown && out.text) {
    const records = namedIn(out.text);
    if (records.length) say({ t: "records", records });
  }
  const how: DigEnd = out.status === "unconfigured" ? "off" : out.status;
  if (out.error && how !== "answered") console.warn(`[dig] ${how} after ${out.rounds} rounds: ${out.error}`);
  say({ t: "end", how, model: modelName(cfg), lookups: out.lookups, ms: Date.now() - from });
}
