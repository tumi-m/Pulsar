"use client";

import { X } from "lucide-react";
import { useMemo } from "react";
import type { AnswerActions } from "@/components/selector/Answer";
import { Composer } from "@/components/selector/Composer";
import { Thread } from "@/components/selector/Thread";
import { useCan, useHearing, useTalk } from "@/components/selector/useTalk";
import { usePlayerActions } from "@/components/player/PlayerProvider";
import { answer, sampleFacts, topicOf, topicsFor } from "@/lib/clips/answers";
import type { Clip, FlipSeed } from "@/lib/clips/feed";
import { deleteCrate, newCrate } from "@/lib/collection";
import { finder, whoIsAsking } from "@/lib/dig/context";
import { slim, type ShelfAnswer, type Talk } from "@/lib/dig/talk";
import { request } from "@/lib/events";
import type { Release } from "@/lib/types";
import { startStation } from "@/lib/station/store";
import { useAtHome } from "@/lib/useAtHome";
import { useRouter } from "next/navigation";
import { useSheetModule } from "@/lib/useSheetModule";

/**
 * Asking about the record on a clip: the same person who is behind the
 * Selector's counter, told which record is on. What's printed on the sleeve,
 * they answer without being asked (lib/clips/answers), and so they do when
 * there is no model.
 */

/** Each record keeps its conversation for the visit. */
const talks = new Map<string, Talk>();

export function ClipChat({ open, onClose, clip, pool, flips }: { open: boolean; onClose(): void; clip: Clip; pool: readonly Release[]; flips: readonly FlipSeed[] }) {
  const sheet = useSheetModule();
  const can = useCan(open);
  const router = useRouter();
  const atHome = useAtHome();
  const actions = usePlayerActions();
  const { playFrom } = actions;
  const [hearing, ear] = useHearing();
  const r = clip.release;
  const topics = useMemo(() => topicsFor(clip), [clip]);
  const own = (topic: Parameters<typeof answer>[0]): ShelfAnswer => {
    const { text, records } = answer(topic, clip, pool, flips);
    return { reply: text, sets: records.length ? [{ picks: records.map((release) => ({ release })) }] : [] };
  };

  const { talk, exchanges, busy } = useTalk(
    {
      context: () => {
        const { from, into } = sampleFacts(r, flips);
        const facts = [
          answer("about", clip, pool, flips).text,
          ...from.slice(0, 3).map((f) => `${f.title} samples ${f.sourceTitle} by ${f.sourceArtist} (${f.sourceYear}).`),
          ...into.slice(0, 3).map((f) => `${f.title} by ${f.artist} (${f.year}) samples ${f.sourceTitle}.`),
        ].filter(Boolean);
        return { ...whoIsAsking(hearing.current), about: { ...slim(r), facts } };
      },
      find: finder(() => [r, ...pool]),
      act: ({ act }) => {
        if (act.kind === "play") playFrom({ source: "selector", label: "SELECTOR", items: act.records }, 0);
        else if (act.kind === "station") startStation(act.records[0], actions);
        else if (act.kind === "crate") return newCrate(act.name, act.records).id;
        else if (act.place === "quests") request("pulsar-open-quests");
        else if (act.place === "crates") atHome(() => request("pulsar-open-crate", "playlist"));
        else if (act.place === "samples") atHome(() => request("pulsar-open-samples"));
        else router.push(act.place === "room" ? "/listen" : `/${act.place}`);
      },
      fallback: async (question) => {
        const topic = topicOf(question);
        const mine = own(topic ?? "about");
        return topic ? mine : { ...mine, reply: `I can’t get to the counter right now, but here’s what’s on the sleeve. ${mine.reply}` };
      },
    },
    talks.get(clip.key)
  );
  if (!talks.has(clip.key)) talks.set(clip.key, talk);

  const on = useMemo<AnswerActions>(
    () => ({
      onAsk: (q) => void talk.ask(q),
      onAgain: () => void talk.again(),
      onOpen: (x) => atHome(() => request("pulsar-open-release", x)),
      onOpenCrates: () => atHome(() => request("pulsar-open-crate", "playlist")),
      onUndo: (id, deed) => {
        if (deed.act.kind === "crate" && deed.act.crateId) deleteCrate(deed.act.crateId);
        talk.undo(id, deed);
      },
    }),
    [atHome, talk]
  );

  if (!sheet) return null;
  const { ResponsivePanel } = sheet;
  return (
    <ResponsivePanel open={open} onClose={onClose} label={`Ask about ${r.title}`} width="min(480px, 40vw)" height="78dvh">
      {ear}
      <div className="panel-head">
        <h2 className="panel-title truncate">{r.title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>
      <Thread exchanges={exchanges} on={on}>
        <p className="chat-open">Ask about the record, the sample, or what to hear next.</p>
      </Thread>
      <div className="dig-foot">
        <div className="scrollbar-none flex gap-2 overflow-x-auto pb-2.5">
          {topics.map((t) => (
            <button key={t.id} type="button" disabled={busy} className="deck-key press-key h-10 flex-none px-4 text-[14px]" onClick={() => talk.put(t.ask, own(t.id))}>
              {t.ask}
            </button>
          ))}
        </div>
        <Composer can={can} busy={busy} placeholder="Ask anything about it" onSend={(text, o) => void talk.ask(text, o)} onStop={() => talk.stop()} />
      </div>
    </ResponsivePanel>
  );
}
