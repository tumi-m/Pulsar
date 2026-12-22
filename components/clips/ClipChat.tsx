"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Pause, Play, X } from "lucide-react";
import { Artwork } from "@/components/Artwork";
import { usePlayerActions } from "@/components/player/PlayerProvider";
import { answer, sampleFacts, topicOf, topicsFor, type Topic } from "@/lib/clips/answers";
import { similar, type Clip, type FlipSeed } from "@/lib/clips/feed";
import { useTrackState } from "@/lib/playerStore";
import type { Release } from "@/lib/types";
import { useSheetModule } from "@/lib/useSheetModule";

interface Said {
  id: number;
  mine: boolean;
  text: string;
  records?: Release[];
}
/** Each record keeps its conversation for the visit. */
const talks = new Map<string, Said[]>();
let nextId = 1;

export function ClipChat({ open, onClose, clip, pool, flips }: { open: boolean; onClose(): void; clip: Clip; pool: readonly Release[]; flips: readonly FlipSeed[] }) {
  const sheet = useSheetModule();
  const [said, setSaid] = useState<Said[]>(() => talks.get(clip.key) ?? []);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const asking = useRef<AbortController | null>(null);
  const r = clip.release;
  const topics = useMemo(() => topicsFor(clip), [clip]);

  useEffect(() => () => asking.current?.abort(), []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [said, busy]);

  const add = (...more: Omit<Said, "id">[]) =>
    setSaid((s) => {
      const all = [...s, ...more.map((m) => ({ ...m, id: nextId++ }))].slice(-40);
      talks.set(clip.key, all);
      return all;
    });

  const askTopic = (id: Topic, words: string) => {
    if (busy) return;
    const a = answer(id, clip, pool, flips);
    add({ mine: true, text: words }, { mine: false, text: a.text, records: a.records });
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    setBusy(true);
    const before = said.slice(-7).map((m) => ({ role: m.mine ? "user" : "assistant", content: m.text }));
    add({ mine: true, text });
    const shelf = similar(r, pool, 8);
    const { from, into } = sampleFacts(r, flips);
    const facts = [
      answer("about", clip, pool, flips).text,
      ...from.slice(0, 3).map((f) => `${f.title} samples ${f.sourceTitle} by ${f.sourceArtist} (${f.sourceYear}).`),
      ...into.slice(0, 3).map((f) => `${f.title} by ${f.artist} (${f.year}) samples ${f.sourceTitle}.`),
    ].filter(Boolean);
    asking.current?.abort();
    const ctl = (asking.current = new AbortController());
    type Got = { reply: string | null; play?: number[] };
    const got = await fetch("/api/record-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctl.signal,
      body: JSON.stringify({
        record: { artist: r.artist, title: r.title, year: r.release_date.startsWith("1900") ? null : r.release_date.slice(0, 4), genre: r.genre },
        facts,
        shelf: shelf.map((s) => `${s.title} by ${s.artist}`),
        messages: [...before, { role: "user", content: text }],
      }),
    })
      .then((x) => (x.ok ? (x.json() as Promise<Got>) : null))
      .catch(() => null);
    if (ctl.signal.aborted) return;
    setBusy(false);
    if (got?.reply) return add({ mine: false, text: got.reply, records: (got.play ?? []).map((i) => shelf[i]).filter(Boolean) });
    const topic = topicOf(text);
    const own = answer(topic ?? "about", clip, pool, flips);
    add({ mine: false, text: topic ? own.text : `I can’t get to the counter right now, but here’s what’s on the sleeve. ${own.text}`, records: own.records });
  };

  if (!sheet) return null;
  const { ResponsivePanel } = sheet;
  return (
    <ResponsivePanel open={open} onClose={onClose} label={`Ask about ${r.title}`} width="min(440px, 40vw)" height="66dvh">
      <div className="panel-head">
        <h2 className="panel-title truncate">{r.title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>
      <div className="chat-log" role="log" aria-label="Conversation">
        {!said.length && <p className="chat-open">Ask about the record, the sample, or what to hear next.</p>}
        {said.map((m) => (
          <div key={m.id} className="chat-turn" data-mine={m.mine || undefined}>
            <p>{m.text}</p>
            {m.records?.map((x) => <Suggested key={x.id} release={x} />)}
          </div>
        ))}
        {busy && (
          <div className="chat-turn" role="status" aria-label="Thinking">
            <p className="chat-dots" aria-hidden>
              <i />
              <i />
              <i />
            </p>
          </div>
        )}
        <div ref={end} />
      </div>
      <div className="chat-foot">
        <div className="scrollbar-none flex gap-2 overflow-x-auto pb-2.5">
          {topics.map((t) => (
            <button key={t.id} type="button" className="deck-key press-key h-10 flex-none px-4 text-[14px]" onClick={() => askTopic(t.id, t.ask)}>
              {t.ask}
            </button>
          ))}
        </div>
        <form
          className="search-well"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input value={draft} maxLength={400} onChange={(e) => setDraft(e.target.value)} placeholder="Ask anything about it" aria-label="Your question" enterKeyHint="send" autoComplete="off" />
          <button type="submit" aria-label="Send" disabled={!draft.trim() || busy} className="play-key press-key -mr-2.5 flex h-9 w-9 flex-none items-center justify-center disabled:opacity-40">
            <ArrowUp size={18} strokeWidth={2.4} aria-hidden />
          </button>
        </form>
      </div>
    </ResponsivePanel>
  );
}

function Suggested({ release }: { release: Release }) {
  const { play, toggle } = usePlayerActions();
  const state = useTrackState(release.id);
  const on = state === "playing";
  return (
    <button type="button" className="chat-record press-key" onClick={() => (state ? toggle() : play(release))} aria-label={`${on ? "Pause" : "Play"} ${release.title} by ${release.artist}`}>
      <span className="chat-record-art">
        <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="52px" />
      </span>
      <span className="min-w-0 flex-1">
        <b>{release.title}</b>
        <small>{release.artist}</small>
      </span>
      {on ? <Pause size={18} strokeWidth={0} className="fill-current" aria-hidden /> : <Play size={18} strokeWidth={0} className="fill-current" aria-hidden />}
    </button>
  );
}
