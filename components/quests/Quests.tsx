"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { Check, X } from "lucide-react";
import { on, onRequest, request } from "@/lib/events";
import { DUR, EASE, SPRING_SOFT, useReducedMotion } from "@/lib/motion";
import { MAX_ACTIVE_QUESTS, abandonQuest, addQuest, useQuests } from "@/lib/quests/store";
import { doneCount, trackedQuest } from "@/lib/quests/track";
import { filterPrompt, requestHint, requestQuest } from "@/lib/quests/client";
import type { EarnedBadge, ListenStep, Quest, QuestAccent, QuestProgress, QuestStep, StepProgress } from "@/lib/quests/types";
import { useTrackState } from "@/lib/playerStore";
import type { QueueInit } from "@/lib/queue";
import { useAtHome } from "@/lib/useAtHome";
import { afterClose } from "@/lib/useBackClose";
import { useSheetModule } from "@/lib/useSheetModule";
import { usePlayerActions } from "../player/PlayerProvider";
import { TapeLoader } from "../TapeLoader";
import "./quests.css";

/* Quest text is written by a model: everything below renders it as text. */

const ACCENT: Record<QuestAccent, string> = {
  sony: "#ffab8f",
  tps: "#a99bff",
  sport: "#ffdf9e",
  lcd: "#8fe6e0",
  vu: "#ff8fa3",
};
const accentVar = (a: QuestAccent) => ({ "--accent": ACCENT[a] }) as CSSProperties;

/** How long the "step done" strip stays, and a finished quest's. */
const STRIP_MS = 3_200;
const FINISHED_MS = 6_500;
/** A step marked done longer ago than this came from another device or tab. */
const JUST_NOW_MS = 10_000;

const DIGGING = [
  "Flipping through the crates",
  "Checking the liner notes",
  "Holding one up to the light",
  "Asking behind the counter",
  "Reading the run-out groove",
];

/** What a step's key says. "listen" has its own (PlayKey). */
const GO: Record<QuestStep["kind"], string> = {
  listen: "Play",
  listen_matching: "Find some",
  crate: "Open",
  crate_matching: "Find some",
  favorite: "Open",
  open_samples: "Open",
  export: "Export",
};

/** Take the listener to where a step gets done. */
function useGo(close: () => void) {
  const router = useRouter();
  const pathname = usePathname();
  const atHome = useAtHome();
  return useCallback(
    (step: QuestStep) => {
      close();
      afterClose(() => {
        switch (step.kind) {
          case "listen":
          case "crate":
          case "favorite":
            // The album sheet has the crate and favourite keys.
            return atHome(() => request("pulsar-open-release", step.release));
          case "listen_matching":
          case "crate_matching":
            return request("pulsar-ai-ask", filterPrompt(step.filter));
          case "export":
            return atHome(() => request("pulsar-open-crate", "playlist"));
          case "open_samples": {
            const url = `/samples?${new URLSearchParams({ artist: step.song.artist, title: step.song.title })}`;
            // Already there, a new query alone wouldn't start a new lookup.
            if (pathname === "/samples") window.location.assign(url);
            else router.push(url);
          }
        }
      });
    },
    [atHome, close, pathname, router]
  );
}

const stepKey = (next: boolean) => `jc-key ${next ? "jc-key-next" : ""} press-key flex h-11 items-center px-4`;

/**
 * A listen step plays right here, with the quest's other unheard records
 * queued behind it, so the listener can watch the step tick itself off.
 */
function PlayKey({ step, queue, next }: { step: ListenStep; queue: QueueInit; next: boolean }) {
  const { playFrom, toggle } = usePlayerActions();
  const track = useTrackState(step.release.id);
  const text = track === "playing" ? "Pause" : GO.listen;
  return (
    <button
      type="button"
      onClick={() => (track ? toggle() : playFrom(queue, Math.max(0, queue.items.findIndex((r) => r.id === step.release.id))))}
      aria-label={`${text}: ${step.label}`}
      className={stepKey(next)}
    >
      <span className="key-legend">{text}</span>
    </button>
  );
}

/** The step's number, with a pencil tick through it once it is done. */
function StepNumber({ n, done, fresh }: { n: number; done: boolean; fresh: boolean }) {
  return (
    <span className="jc-num" aria-hidden>
      <span className={done ? "opacity-45" : ""}>{n}</span>
      {done && (
        <svg viewBox="0 0 34 34" className="jc-tick" data-fresh={fresh ? "" : undefined}>
          <path pathLength={1} d="M5 18.5 C8 20.5 10.5 24 12.5 28.5 C16 18 22 9.5 31 4" />
        </svg>
      )}
    </span>
  );
}

function StepRow({
  quest,
  step,
  index,
  progress,
  fresh,
  next,
  queue,
  onGo,
}: {
  quest: Quest;
  step: QuestStep;
  index: number;
  progress: StepProgress | undefined;
  /** Finished since the card was last looked at: draw the tick in. */
  fresh: boolean;
  /** The first step still to do: its key is the filled one. */
  next: boolean;
  /** The quest's records still to be heard. */
  queue: QueueInit;
  onGo: (step: QuestStep) => void;
}) {
  const [hint, setHint] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const done = Boolean(progress?.done);
  const goal = "count" in step ? step.count : 1;
  const count = done ? goal : Math.min(progress?.count ?? 0, goal);

  const ask = async () => {
    setAsking(true);
    setHint(await requestHint(quest, step));
    setAsking(false);
  };

  return (
    <li className="jc-step" style={{ "--i": index } as CSSProperties}>
      <StepNumber n={index + 1} done={done} fresh={fresh} />
      <div className="min-w-0 self-center">
        <p className={`text-[16px] font-medium leading-snug [overflow-wrap:anywhere] ${done ? "opacity-60" : ""}`}>
          {step.label}
          {done && <span className="sr-only"> (done)</span>}
        </p>
        {goal > 1 && !done && (
          <div className="mt-2 flex items-center gap-3">
            <span className="jc-pack flex-1" aria-hidden>
              <span style={{ transform: `scaleX(${count / goal})` }} />
            </span>
            <span className="text-[14px] font-medium tabular-nums">
              {count} of {goal}
            </span>
          </div>
        )}
        {!done && !hint && (
          <button
            type="button"
            onClick={ask}
            aria-disabled={asking}
            aria-label={`Hint for step ${index + 1}`}
            className="-ml-1 mt-0.5 min-h-9 px-1 text-[14px] font-medium underline decoration-black/35 underline-offset-4 hover:decoration-black"
          >
            {asking ? "Finding a hint…" : "Hint"}
          </button>
        )}
      </div>
      {!done &&
        (step.kind === "listen" ? (
          <PlayKey step={step} queue={queue} next={next} />
        ) : (
          <button type="button" onClick={() => onGo(step)} aria-label={`${GO[step.kind]}: ${step.label}`} className={stepKey(next)}>
            <span className="key-legend">{GO[step.kind]}</span>
          </button>
        ))}
      <div role="status" className="col-start-2 col-end-[-1] empty:hidden">
        {!done && hint && <p className="jc-hint">{hint}</p>}
      </div>
    </li>
  );
}

function JCard({
  quest,
  progress,
  finished,
  arrive,
  seen,
  onGo,
  onDrop,
  onShelve,
}: {
  quest: Quest;
  progress: QuestProgress | undefined;
  finished: boolean;
  arrive: boolean;
  /** Step keys already shown as done, so only new ones draw their tick. */
  seen: Set<string>;
  onGo: (step: QuestStep) => void;
  onDrop: () => void;
  onShelve: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const isDone = (s: QuestStep) => finished || Boolean(progress?.steps[s.id]?.done);
  const queue: QueueInit = {
    source: "quest",
    label: quest.title,
    items: quest.steps.flatMap((s) => (s.kind === "listen" && !isDone(s) ? [s.release] : [])),
    mode: "cont",
  };
  const nextId = quest.steps.find((s) => !isDone(s))?.id;
  const key = (s: QuestStep) => `${quest.id}/${s.id}`;
  // Read once per mount of the card: marking them seen must not stop a tick
  // that is still being drawn.
  const [known] = useState(() => new Set(seen));

  useEffect(() => {
    for (const s of quest.steps) if (isDone(s)) seen.add(`${quest.id}/${s.id}`);
  });

  return (
    <article
      className="jc"
      style={accentVar(quest.badge.accent)}
      data-arrive={arrive ? "" : undefined}
      aria-label={quest.title}
    >
      {/* Keyed: a layoutId has to be there from the first mount for the shelf
          to pick the spine up from here. */}
      <motion.span
        key={finished ? "finished" : "running"}
        layoutId={finished ? `spine-${quest.id}` : undefined}
        className="jc-spine"
        aria-hidden
      >
        {quest.badge.name}
      </motion.span>
      <div className="min-w-0 px-4 pb-4 pt-4">
        <p className="text-[14px] font-medium">{quest.kind === "daily" ? "Today’s quest" : "Your quest"}</p>
        <h3 className="jc-title mt-1.5">{quest.title}</h3>
        <p className="mt-2.5 text-[15.5px] leading-snug">{quest.blurb}</p>
        <ol className="mt-4">
          {quest.steps.map((s, i) => (
            <StepRow
              key={s.id}
              quest={quest}
              step={s}
              index={i}
              progress={finished ? { count: 1, seen: [], ...progress?.steps[s.id], done: true } : progress?.steps[s.id]}
              fresh={isDone(s) && !known.has(key(s))}
              next={s.id === nextId}
              queue={queue}
              onGo={onGo}
            />
          ))}
        </ol>
        {finished ? (
          <div className="border-t border-black/20">
            <div className="flex h-24 items-center justify-between gap-3">
              <p className="text-[15.5px] font-medium leading-snug">Quest complete</p>
              <span className="jc-stamp" aria-hidden>
                Dubbed
              </span>
            </div>
            <button type="button" onClick={onShelve} className="jc-key jc-key-next press-key flex h-12 w-full items-center justify-center">
              <span className="key-legend text-[14px]">Put it on the shelf</span>
            </button>
          </div>
        ) : (
          <div className="flex min-h-11 items-center justify-between gap-3 border-t border-black/20 pt-2 text-[14px]">
            <span className="min-w-0">{quest.source === "ai" ? "Written by DeepSeek" : "Put together by Pulsar"}</span>
            <button
              type="button"
              onClick={() => (confirming ? onDrop() : setConfirming(true))}
              onBlur={() => setConfirming(false)}
              className={`min-h-11 flex-shrink-0 px-1 font-medium underline underline-offset-4 ${confirming ? "font-semibold text-[#a82a0b]" : "decoration-black/35"}`}
            >
              {confirming ? "Give up and lose the progress?" : "Give up this quest"}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

/** Earned badges: spines in a rack, newest first. */
function Shelf({ badges, newest }: { badges: readonly EarnedBadge[]; newest: string | null }) {
  return (
    <section>
      <h3 className="album-h">Your shelf</h3>
      <ul className="rack scrollbar-none">
        {badges.map((b) => (
          <li key={b.questId} className="flex-none">
            <motion.span
              layoutId={`spine-${b.questId}`}
              transition={SPRING_SOFT}
              className="jc-spine"
              style={accentVar(b.badge.accent)}
              data-new={b.questId === newest ? "" : undefined}
              title={`${b.badge.name}: ${b.title}`}
            >
              {b.badge.name}
            </motion.span>
          </li>
        ))}
        <li className="rack-rest" aria-hidden />
      </ul>
      <p className="mt-2.5 text-[14px] text-ink/75">
        {badges.length
          ? `${badges.length} ${badges.length === 1 ? "quest" : "quests"} finished`
          : "Finish a quest and its spine stands here."}
      </p>
    </section>
  );
}

/** "Dig up a quest": a personal one, written while you wait. */
function Dig({ digging, error, full, first, onDig, onCancel }: { digging: boolean; error: string; full: boolean; first: boolean; onDig: () => void; onCancel: () => void }) {
  const [line, setLine] = useState(0);
  useEffect(() => {
    if (!digging) return;
    const t = setInterval(() => setLine((l) => (l + 1) % DIGGING.length), 3_600);
    return () => {
      clearInterval(t);
      setLine(0);
    };
  }, [digging]);

  return (
    <section>
      <h3 className="album-h">{first ? "Dig up a quest" : "Dig up another"}</h3>
      {digging ? (
        <div className="flex items-center gap-4">
          <TapeLoader className="h-11 w-[88px] flex-shrink-0 sm:h-14 sm:w-28" />
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-medium" aria-hidden>
              {DIGGING[line]}…
            </p>
            <p role="status" className="text-[14px] text-ink/75">
              This can take half a minute.
            </p>
          </div>
          <button type="button" onClick={onCancel} className="deck-key press-key h-11 px-4 text-[14px] font-medium">
            Cancel
          </button>
        </div>
      ) : (
        <>
          <p className="text-[15px] leading-relaxed text-ink/80">
            {full
              ? `You have ${MAX_ACTIVE_QUESTS} quests going. Finish or drop one to make room.`
              : first
                ? "A new quest arrives every day. Until then, have one written for you, from what you crate and love."
                : "Written for you, from what you crate and love."}
          </p>
          {!full && (
            <button type="button" onClick={onDig} className={`${first ? "play-key" : "deck-key"} press-key mt-3 flex h-12 items-center px-5`}>
              <span className="key-legend text-[14px]">{error ? "Try again" : "Dig up a quest"}</span>
            </button>
          )}
          <p role="alert" className="text-[15px] text-[#ff8b7e] [&:not(:empty)]:mt-3">
            {error}
          </p>
        </>
      )}
    </section>
  );
}

interface Strip {
  key: string;
  text: string;
  detail: string;
}

/**
 * Quests: the panel, and the strip that says a step is done wherever the
 * listener is. Mounted once in the layout (LazyQuests); lib/quests does the
 * counting, this shows it.
 */
export function Quests() {
  const view = useQuests();
  const { active, progress, badges, ready } = view;
  const sheet = useSheetModule();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [arrived, setArrived] = useState<string | null>(null);
  /** A finished quest, held as a card until it is put on the shelf. */
  const [dubbed, setDubbed] = useState<Quest | null>(null);
  const [shelved, setShelved] = useState<string | null>(null);
  const [digging, setDigging] = useState(false);
  const [error, setError] = useState("");
  const [strip, setStrip] = useState<Strip | null>(null);
  const [seen] = useState(() => new Set<string>());
  const dig = useRef<AbortController | null>(null);

  const close = useCallback(() => setOpen(false), []);
  const go = useGo(close);
  useEffect(() => onRequest("pulsar-open-quests", () => setOpen(true)), []);
  useEffect(() => () => dig.current?.abort(), []);

  // The store drops a finished quest from the board as it announces it, so
  // keep every quest that has been on it.
  const boardRef = useRef(new Map<string, Quest>());
  const before = useRef<Record<string, QuestProgress> | null>(null);
  useEffect(() => {
    if (!ready) return;
    for (const q of active) boardRef.current.set(q.id, q);
    const prev = before.current;
    before.current = progress;
    if (!prev) {
      // Ticked on an earlier visit: nothing to draw in.
      for (const q of active) for (const s of q.steps) if (progress[q.id]?.steps[s.id]?.done) seen.add(`${q.id}/${s.id}`);
      return;
    }
    for (const q of active) {
      for (const s of q.steps) {
        const now = progress[q.id]?.steps[s.id];
        if (!now?.done || prev[q.id]?.steps[s.id]?.done || !prev[q.id]) continue;
        if (now.doneAt && Date.now() - Date.parse(now.doneAt) > JUST_NOW_MS) continue;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- answering a change in an external store
        setStrip({ key: `${q.id}/${s.id}`, text: s.label, detail: `${doneCount(q, progress[q.id])}/${q.steps.length}` });
      }
    }
  }, [active, progress, ready, seen]);

  useEffect(
    () =>
      on("pulsar-quest-complete", ({ questId, title }) => {
        const quest = boardRef.current.get(questId);
        if (quest) setDubbed(quest);
        setStrip({ key: questId, text: title, detail: "Quest complete" });
      }),
    []
  );

  useEffect(() => {
    if (!strip) return;
    const t = setTimeout(() => setStrip(null), strip.detail === "Quest complete" ? FINISHED_MS : STRIP_MS);
    return () => clearTimeout(t);
  }, [strip]);

  // The card is at the top, and what brings a new one is further down: on a
  // phone it came in where nobody could see it.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked) scroller.current?.scrollTo?.({ top: 0, behavior: reduce ? "auto" : "smooth" });
  }, [picked, reduce]);

  const current = dubbed ?? active.find((q) => q.id === picked) ?? trackedQuest(view);
  const others = active.filter((q) => q.id !== current?.id);
  const shelf = useMemo(() => badges.filter((b) => b.questId !== dubbed?.id), [badges, dubbed]);

  const startDig = async () => {
    const ctl = new AbortController();
    dig.current = ctl;
    setDigging(true);
    setError("");
    const answer = await requestQuest(ctl.signal);
    if (dig.current !== ctl) return;
    dig.current = null;
    setDigging(false);
    if (!answer.ok) {
      setError(answer.message);
      return;
    }
    if (!addQuest(answer.quest)) {
      setError("There was no room for that one. Drop a quest and try again.");
      return;
    }
    setArrived(answer.quest.id);
    setPicked(answer.quest.id);
    if (!open) setStrip({ key: answer.quest.id, text: answer.quest.title, detail: "New quest" });
  };
  const cancelDig = () => {
    dig.current?.abort();
    dig.current = null;
    setDigging(false);
  };

  return (
    <>
      {sheet && (
        <sheet.ResponsivePanel open={open} onClose={close} label="Quests" width="min(520px, 50vw)" height="90dvh">
          <div data-sheet-drag="" className="panel-head touch-none lg:touch-auto">
            <h2 className="panel-title">Quests</h2>
            <button type="button" onClick={close} aria-label="Close" className="panel-key">
              <X size={20} aria-hidden />
            </button>
          </div>
          <LayoutGroup>
            <motion.div ref={scroller} layoutScroll className="grid auto-rows-max grid-cols-1 gap-8 min-h-0 flex-1 content-start overflow-y-auto overscroll-contain px-4 pb-8 pt-4 sm:px-5">
              {current && (
                <JCard
                  key={current.id}
                  quest={current}
                  progress={progress[current.id]}
                  finished={dubbed !== null}
                  arrive={arrived === current.id}
                  seen={seen}
                  onGo={go}
                  onDrop={() => {
                    setPicked(null);
                    abandonQuest(current.id);
                  }}
                  onShelve={() => {
                    setShelved(current.id);
                    setPicked(null);
                    setDubbed(null);
                  }}
                />
              )}

              {others.length > 0 && !dubbed && (
                <section>
                  <h3 className="album-h">Also going</h3>
                  <ul className="-mx-2">
                    {others.map((q) => (
                      <li key={q.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setArrived(q.id);
                            setPicked(q.id);
                          }}
                          className="press-surface flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 text-left hover:bg-white/[0.06]"
                        >
                          <span className="h-10 w-2.5 flex-shrink-0 rounded-[2px]" style={{ background: ACCENT[q.badge.accent] }} aria-hidden />
                          <span className="min-w-0 flex-1 truncate text-[16px] font-medium">{q.title}</span>
                          <span className="flex-shrink-0 text-[14px] tabular-nums text-ink/80">
                            {doneCount(q, progress[q.id])} of {q.steps.length}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <Dig
                digging={digging}
                error={error}
                full={active.length >= MAX_ACTIVE_QUESTS}
                first={!current}
                onDig={startDig}
                onCancel={cancelDig}
              />
              <Shelf badges={shelf} newest={shelved} />
            </motion.div>
          </LayoutGroup>
        </sheet.ResponsivePanel>
      )}

      {/* Said once per change, wherever the listener is. */}
      <p role="status" className="sr-only">
        {strip ? (strip.detail.includes("/") ? `Quest step done: ${strip.text}` : `${strip.detail}: ${strip.text}`) : ""}
      </p>
      <AnimatePresence>
        {strip && !open && (
          <motion.button
            key={strip.key}
            type="button"
            onClick={() => {
              setStrip(null);
              setOpen(true);
            }}
            aria-label={`${strip.detail}: ${strip.text}. Open quests`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
            transition={{ duration: DUR.base, ease: EASE.out }}
            className="quest-strip on-bar lcd flex min-h-12 items-center gap-3 px-4 text-left font-mono"
          >
            {strip.detail !== "New quest" && <Check size={17} strokeWidth={3} className="flex-shrink-0" aria-hidden />}
            <span className="truncate text-[14px] font-medium">{strip.text}</span>
            <span className="flex-shrink-0 text-[14px] font-semibold tabular-nums">{strip.detail}</span>
          </motion.button>
        )}
      </AnimatePresence>
    </>
  );
}
