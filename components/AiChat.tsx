"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Sparkles,
  X,
  Play,
  Pause,
  Loader2,
  LayoutGrid,
  MessagesSquare,
  ArrowUp,
  RotateCcw,
  ChevronLeft,
} from "lucide-react";
import { CrateIcon } from "./CrateIcon";
import type { Release } from "@/lib/types";
import type { Parsed } from "@/lib/selector";
import { fadeUp, sheet, staggerParent, useReducedMotion, type Reduced, type SwapDir } from "@/lib/motion";
import type { GenreBucket } from "@/lib/utils";
import { usePlayerActions, type QueueInit } from "./player/PlayerProvider";
import { useTrackState } from "@/lib/playerStore";
import { useCollectionMember } from "@/lib/useCollectionState";
import { togglePlaylist, inPlaylist } from "@/lib/collection";
import { QUIZ } from "@/lib/taste";
import { Artwork } from "./Artwork";
import { useScrollLock } from "@/lib/useScrollLock";
import { useDialog } from "@/lib/useDialog";
import { useIsDesktop, useMediaQuery } from "@/lib/useMediaQuery";
import { onRequest } from "@/lib/events";
import { Portal } from "./Portal";
import { PLATFORMS } from "./platforms";
import { MiniPlayer } from "./player/MiniPlayer";
import { TapeLoader } from "./TapeLoader";

/**
 * The Selector (docs/redesign.md §4.8).
 *
 * Shell: a centred modal from lg up (lib/motion `sheet()`, z-modal, centred by
 * a flex wrapper because Motion owns the panel's `transform`), and a
 * `coverBar` BottomSheet below — it covers the transport, so it carries its
 * own MiniPlayer. Both are one opaque deck surface over a flat scrim: no
 * backdrop-filter anywhere, and the "AI" aurora is one static gradient. The
 * blurred, drifting version repainted the whole panel every frame it was
 * open (11 fps on desktop).
 *
 * Inside, the chooser → chat and chooser → survey moves are PanelViews
 * pushes, so Back and Escape step back to the chooser before they close.
 */

const LABEL = "Selector — find music by describing it";

/** The panel: opaque deck at 95%, the same in both shells. */
const SURFACE = "rgba(18,22,26,0.95)";

/** The aurora, as one static gradient: orange from the top, blue in the far corner. */
const AURORA =
  "radial-gradient(36rem 18rem at 50% -3rem, rgba(242,102,44,0.24), rgba(255,206,10,0.09) 55%, transparent 78%)," +
  "radial-gradient(22rem 20rem at 100% 100%, rgba(78,134,199,0.14), transparent 70%)";

/**
 * How long the result rows take to lay down: staggerParent's cap (0.4 s for
 * the whole list, however long). The new turn's bubble scrolls up once they
 * are down, so the reader never chases rows that are still arriving.
 */
const REVEAL_MS = 400;

/** The gap left above the user's bubble when it scrolls to the top (the thread's top padding). */
const BUBBLE_GAP = 6;

/* ── lazy pieces ──────────────────────────────────────────────────
   The panel primitives (components/ui/Sheet) and the keyword scorer stay out
   of "/"'s First Load JS: nothing here renders until the Selector opens. The
   primitives are asked for at mount (the album sheet asks for the same chunk),
   so they are here long before the navbar key is pressed; the scorer is asked
   for when the Selector opens, well before the first question is sent. */

type SheetModule = typeof import("./ui/Sheet");
let sheetModule: SheetModule | null = null;
let sheetLoading: Promise<SheetModule> | null = null;
function loadSheet(): Promise<SheetModule> {
  sheetLoading ??= import("./ui/Sheet").then((m) => (sheetModule = m));
  return sheetLoading;
}
function useSheetModule(): SheetModule | null {
  const [mod, setMod] = useState(sheetModule);
  useEffect(() => {
    if (mod) return;
    let live = true;
    loadSheet().then(
      (m) => live && setMod(m),
      () => {
        sheetLoading = null; // a failed chunk load can be retried by the next mount
      }
    );
    return () => {
      live = false;
    };
  }, [mod]);
  return mod;
}

type SelectorModule = typeof import("@/lib/selector");
let selectorModule: SelectorModule | null = null;
let selectorLoading: Promise<SelectorModule> | null = null;
function loadSelector(): Promise<SelectorModule> {
  selectorLoading ??= import("@/lib/selector").then(
    (m) => (selectorModule = m),
    (err) => {
      selectorLoading = null; // retry on the next question
      throw err;
    }
  );
  return selectorLoading;
}

/* ── in-panel navigation ──────────────────────────────────────────
   The chooser is the root view; chat and the survey's start are pushed on
   it. PanelViews pops them on Back / Escape before the panel closes. */

type View = "choose" | "chat" | "survey";

/** A view stack and the direction of its last move, for PanelViews. */
function usePanelNav() {
  const [nav, setNav] = useState<{ stack: View[]; dir: SwapDir }>({ stack: ["choose"], dir: 0 });
  const push = useCallback(
    (v: View) => setNav((n) => (n.stack[n.stack.length - 1] === v ? n : { stack: [...n.stack, v], dir: 1 })),
    []
  );
  const pop = useCallback(
    () => setNav((n) => (n.stack.length > 1 ? { stack: n.stack.slice(0, -1), dir: -1 } : n)),
    []
  );
  const reset = useCallback(
    () => setNav((n) => (n.stack.length === 1 && n.dir === 0 ? n : { stack: ["choose"], dir: 0 })),
    []
  );
  return { view: nav.stack[nav.stack.length - 1], depth: nav.stack.length - 1, dir: nav.dir, push, pop, reset };
}

interface AiChatProps {
  releases: Release[];
}

const uniq = <T,>(xs: T[]) => Array.from(new Set(xs));

/** One exchange: the prompt, the signals derived from it, and the matches. */
interface Turn {
  id: string;
  prompt: string;
  signals: Parsed;
  results: Release[];
  source: "llm" | "fallback";
  model?: string;
  /** true once the model has re-ranked this turn's shortlist */
  reranked?: boolean;
}

const SUGGESTIONS = [
  "dreamy chillwave for a late-night drive",
  "energetic 90s hip-hop for the gym",
  "melancholic indie for a rainy day",
  "euphoric house to dance to",
];

export function AiChat({ releases }: AiChatProps) {
  const [open, setOpen] = useState(false);
  const nav = usePanelNav();
  const { push: navPush, pop: navPop, reset: navReset } = nav;
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [thinking, setThinking] = useState(false);
  /** Turn ids: unique for the visit, so a late re-rank finds only its own turn. */
  const turnSeq = useRef(0);
  const reduce = useReducedMotion();
  // Phone-sized: shorter placeholders, and Enter makes a newline (send is a tap).
  const isMobile = !useMediaQuery("(min-width: 640px)");
  const desktop = useIsDesktop();
  const mod = useSheetModule();

  // The desktop modal's own wiring. Below lg, BottomSheet brings the same
  // three (focus and trap, scroll lock, Back / Escape) itself.
  const modalOpen = open && desktop && mod !== null;
  useScrollLock(modalOpen);
  const dialogRef = useDialog<HTMLDivElement>(modalOpen, { modal: true });

  // The navbar AI button fires "pulsar-ai-activate" → show the chooser first.
  // onRequest also takes a press made before this mounted (lib/events).
  useEffect(
    () =>
      onRequest("pulsar-ai-activate", () => {
        navReset();
        setOpen(true);
        void loadSelector().catch(() => {});
      }),
    [navReset]
  );

  const close = useCallback(() => setOpen(false), []);
  const startSurvey = useCallback(() => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent("pulsar-retake-quiz"));
  }, []);

  /* ── the thread's scroll ────────────────────────────────────────
     It used to smooth-scroll to the bottom on every change of turns or
     thinking, so a new answer ended with the list scrolled to result 8 or
     later and the question that asked for it off the top. Now:
       - while "thinking" shows, the thread is pinned to the bottom, where
         the indicator is;
       - when a turn's results arrive, that turn's own bubble is brought to
         the top, once: at once under reduced motion, otherwise after the
         rows have laid down. A re-rank or a dropped chip reorders the same
         turn and never scrolls. */
  const threadEl = useRef<HTMLDivElement | null>(null);
  // Callback refs with cleanups: during a view push the leaving copy of the
  // chat view is still mounted, and its detach must not clear the new one's.
  const threadRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    threadEl.current = el;
    return () => {
      if (threadEl.current === el) threadEl.current = null;
    };
  }, []);
  const bubbles = useRef(new Map<string, HTMLElement>());
  const registerBubble = useCallback((id: string, el: HTMLElement) => {
    bubbles.current.set(id, el);
    return () => {
      if (bubbles.current.get(id) === el) bubbles.current.delete(id);
    };
  }, []);
  const placed = useRef<string | null>(null);
  const pending = useRef<number | null>(null);
  const cancelPending = useCallback(() => {
    if (pending.current !== null) window.clearTimeout(pending.current);
    pending.current = null;
  }, []);

  const lastTurn = turns[turns.length - 1];
  const lastId = lastTurn?.id ?? null;
  const lastHasRows = (lastTurn?.results.length ?? 0) > 0;

  useLayoutEffect(() => {
    if (!lastId || placed.current === lastId) return;
    const toTop = (behavior: ScrollBehavior) => {
      pending.current = null;
      placed.current = lastId;
      const thread = threadEl.current;
      const bubble = bubbles.current.get(lastId);
      if (!thread || !bubble) return;
      const top =
        bubble.getBoundingClientRect().top - thread.getBoundingClientRect().top + thread.scrollTop - BUBBLE_GAP;
      thread.scrollTo({ top: Math.max(0, top), behavior });
    };
    // Before paint under reduce: the answer simply appears with its question on top.
    if (reduce) {
      toTop("instant");
      return;
    }
    pending.current = window.setTimeout(() => toTop("smooth"), lastHasRows ? REVEAL_MS : 0);
    return cancelPending;
  }, [lastId, lastHasRows, reduce, cancelPending]);

  useEffect(() => {
    if (!thinking) return;
    // A question sent while the last answer's bubble was still waiting to
    // move: the indicator wins.
    cancelPending();
    const thread = threadEl.current;
    if (!thread) return;
    thread.scrollTo({ top: thread.scrollHeight, behavior: reduce ? "instant" : "smooth" });
  }, [thinking, reduce, cancelPending]);

  const run = async (raw?: string) => {
    const prompt = (raw ?? text).trim();
    if (!prompt || thinking) return;
    setText("");
    setThinking(true);
    let sel: SelectorModule;
    try {
      sel = await loadSelector();
    } catch {
      // The scorer's chunk didn't arrive (offline): give the words back.
      setThinking(false);
      setText(prompt);
      return;
    }
    const { parse, buildList, resolveGenres } = sel;
    // Agentic path: ask the model to extract structured signals from free
    // text, then feed those into the scorer. Falls back to the keyless keyword
    // matcher instantly if the model is unreachable or unconfigured.
    let parsed = parse(prompt);
    let source: Turn["source"] = "fallback";
    let model: string | undefined;
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const llm = await res.json();
        if (llm.source === "llm") {
          source = "llm";
          model = llm.model;
        }
        // Merge LLM signals with the keyword parse (union) so the recommender
        // gets the broadest, most accurate signal set.
        //
        // The model's genres are free-form ("chillwave", "boom bap"), so they
        // MUST be resolved to real buckets rather than cast. Casting them broke
        // scoring both ways: no record could match the genre list, and the
        // mismatch penalty then fired on every record that had a genre — so
        // genre-less records won on coincidental title words.
        const { buckets, leftover } = resolveGenres([
          ...parsed.genres,
          ...((llm.genres ?? []) as string[]),
        ]);
        const moods = uniq([...parsed.moods, ...(llm.moods ?? [])]);
        const genres = uniq(buckets);
        const decades = uniq([...parsed.decades, ...(llm.decades ?? [])]);
        // Unmapped genre words join the free text, where they can still match a
        // record's descriptor tags.
        const freeText = `${parsed.freeText} ${llm.freeText ?? ""} ${leftover.join(" ")}`.trim();
        parsed = { moods, genres, decades, freeText };
      }
    } catch {
      /* timeout / network — use the keyword parse as-is */
    }
    // Refinement: each turn carries the union of every signal so far, so the
    // conversation narrows in instead of starting over — "euphoric house",
    // then "slower and more hypnotic", keeps the house signal.
    const prior = turns[turns.length - 1]?.signals;
    if (prior) {
      parsed = {
        moods: uniq([...prior.moods, ...parsed.moods]),
        genres: uniq([...prior.genres, ...parsed.genres]) as GenreBucket[],
        decades: uniq([...prior.decades, ...parsed.decades]),
        freeText: `${prior.freeText} ${parsed.freeText}`.trim(),
      };
    }
    // Show the scorer's answer immediately — the model's judgement is an
    // improvement on it, not a prerequisite for it.
    const scored = buildList(releases, parsed);
    const turnId = `turn-${++turnSeq.current}`;
    setTurns((t) => [...t, { id: turnId, prompt, signals: parsed, results: scored, source, model }]);
    setThinking(false);

    // Then ask the model to re-rank the shortlist by how the records actually
    // SOUND against what was asked for. The scorer can only compare strings; it
    // has no idea what any of these records sound like. Any failure leaves the
    // list exactly as it was.
    void rerank(prompt, scored, turnId);
  };

  /**
   * Second pass: the model sees the actual candidates and reorders them.
   * Applied by turn id so a slow response can't overwrite a newer question.
   */
  const rerank = async (prompt: string, scored: Release[], turnId: string) => {
    const head = scored.slice(0, 40);
    if (head.length < 2) return;
    try {
      const res = await fetch("/api/rerank", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          candidates: head.map((r) => ({
            artist: r.artist,
            title: r.title,
            genre: r.genre,
            year: r.release_date?.slice(0, 4),
            tags: r.tags,
          })),
        }),
        signal: AbortSignal.timeout(14000),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { order: number[] | null; drop?: number[] };
      if (!data.order?.length) return;

      const dropped = new Set(data.drop ?? []);
      const takenIdx = new Set(data.order);
      const reordered = [
        ...data.order.map((i) => head[i]).filter(Boolean),
        // Unjudged candidates keep their relative order behind the ranked ones.
        ...head.filter((_, i) => !takenIdx.has(i) && !dropped.has(i)),
        // Rejected ones go last rather than vanishing, so the match count
        // stays honest and nothing silently disappears.
        ...head.filter((_, i) => dropped.has(i)),
        ...scored.slice(40),
      ];

      setTurns((ts) =>
        ts.map((t) => (t.id === turnId ? { ...t, results: reordered, reranked: true } : t))
      );
    } catch {
      /* timed out or unreachable — the scorer's order stands */
    }
  };

  /** Tap a signal chip on the latest turn to drop it and re-curate instantly. */
  const dropSignal = useCallback(
    (kind: "moods" | "genres" | "decades", value: string) => {
      // A turn exists only once the scorer has loaded, so it is here.
      const buildList = selectorModule?.buildList;
      if (!buildList) return;
      setTurns((ts) => {
        if (!ts.length) return ts;
        const next = [...ts];
        const last = next[next.length - 1];
        const signals = { ...last.signals, [kind]: last.signals[kind].filter((v) => v !== value) };
        next[next.length - 1] = { ...last, signals, results: buildList(releases, signals) };
        return next;
      });
    },
    [releases]
  );

  const reset = () => {
    cancelPending();
    setTurns([]);
    setText("");
  };

  // add the whole generated list to the crate
  const addAll = useCallback((rs: Release[]) => {
    rs.forEach((r) => {
      if (!inPlaylist(r.id)) togglePlaylist(r);
    });
  }, []);

  // The pill in the masthead: is the live model actually answering, or are we
  // in keyword mode? Honest status instead of a silent fallback.
  const status =
    thinking || !lastTurn
      ? { label: thinking ? "Listening…" : "Standby", color: "#f2662c" }
      : lastTurn.source === "llm"
        ? { label: lastTurn.model ?? "DeepSeek", color: "#1DB954" }
        : { label: "Keyword mode", color: "#ffce0a" };

  if (!mod) return null;
  const { BottomSheet, PanelBackHost, PanelViews, scrimVariants } = mod;

  /* ── the selector room: a real conversation ── */
  const chatView = (
    <>
      {/* masthead */}
      <div className="relative flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <IconKey onClick={navPop} label="Back to the chooser">
            <ChevronLeft size={17} />
          </IconKey>
          <span
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl"
            style={{
              background: "var(--grad-transport)",
              boxShadow: "0 6px 18px rgba(242,102,44,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
            }}
          >
            <Sparkles size={14} className="text-deck" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-black uppercase tracking-[0.2em] text-ink">The Selector</p>
            {/* honest status: live model vs keyword fallback */}
            <p className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-ink/40">
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: status.color, boxShadow: `0 0 8px ${status.color}` }}
              />
              {status.label}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <IconKey onClick={() => navPush("survey")} label="Switch to the visual survey" title="Visual survey">
            <LayoutGrid size={15} />
          </IconKey>
          {turns.length > 0 && (
            <IconKey onClick={reset} label="Start the conversation over" title="Start over">
              <RotateCcw size={14} />
            </IconKey>
          )}
          <IconKey onClick={close} label="Close">
            <X size={16} />
          </IconKey>
        </div>
      </div>

      {/* thread — the top padding is the gap a new turn's bubble keeps from the masthead */}
      <div
        ref={threadRef}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-5"
        style={{ paddingTop: BUBBLE_GAP }}
      >
        {turns.length === 0 && !thinking && (
          <div className="flex h-full min-h-[30dvh] flex-col items-center justify-center gap-3 text-center">
            <span
              className="flex h-16 w-16 items-center justify-center rounded-3xl"
              style={{
                background: "var(--grad-transport)",
                boxShadow: "0 10px 30px rgba(242,102,44,0.45), inset 0 1px 0 rgba(255,255,255,0.4)",
              }}
            >
              <MessagesSquare size={26} className="text-deck" />
            </span>
            <p className="text-lg font-black uppercase tracking-[0.18em] text-ink">What should the room sound like?</p>
            <p className="max-w-sm text-xs leading-relaxed text-ink/45">
              Describe a mood, an era or a genre — then keep talking to refine it. “euphoric house” → “slower, more
              hypnotic”.
            </p>
            <div className="mt-1 flex max-w-md flex-wrap justify-center gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => run(s)}
                  className="rounded-full border border-ink/[0.12] px-3 py-1.5 text-[10px] text-ink/55 transition-colors duration-fast hover:border-sony/50 hover:bg-sony/10 hover:text-ink"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t, i) => (
          <TurnBlock
            key={t.id}
            turn={t}
            isLast={i === turns.length - 1}
            onDropSignal={dropSignal}
            onCrateAll={addAll}
            registerBubble={registerBubble}
          />
        ))}

        {thinking && (
          <div className="mb-4 mt-2 flex items-center gap-3">
            <span
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-2xl"
              style={{ background: "var(--grad-transport)" }}
            >
              <Sparkles size={14} className="text-deck" />
            </span>
            <div className="flex" aria-label="Thinking">
              {/* A tape playing while the model listens. Under
                  reduced motion it holds still; the words beside it
                  carry the meaning either way. */}
              <TapeLoader className="h-10 w-20" />
            </div>
            <span className="text-[11px] text-ink/50">Reading the room…</span>
          </div>
        )}
      </div>

      {/* Transport for the previews started from the result rows. The
          Selector covers the now-playing bar (z-modal over z-player), so it
          carries its own: art, title, ⏮ ▶ ⏭. */}
      <div className="relative px-3 sm:px-4">
        <MiniPlayer />
      </div>

      {/* composer */}
      <div className="relative border-t border-white/[0.08] p-3 pt-2.5 sm:p-4 sm:pt-3">
        <div className="flex items-end gap-2 rounded-2xl border border-ink/[0.12] bg-ink/[0.04] p-2 transition-colors duration-fast focus-within:border-sony/50">
          <textarea
            // Opening a conversation puts the cursor where you type (PanelViews
            // focuses this on the push), not on the Close button that happens
            // to come first in the DOM.
            data-dialog-autofocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends on desktop (multiline via Shift+Enter); on
              // touch keyboards Enter should newline, send is a tap.
              if (e.key === "Enter" && !e.shiftKey && !isMobile) {
                e.preventDefault();
                run();
              }
            }}
            // Short on phones: a one-row textarea wraps a long
            // placeholder and clips its second line.
            placeholder={
              turns.length
                ? isMobile
                  ? "Refine it — “slower”, “more 80s”…"
                  : "Refine it — “slower”, “add sax”, “more 80s”…"
                : isMobile
                  ? "Describe the vibe…"
                  : "Describe the vibe — mood, genre, era, anything…"
            }
            rows={1}
            // 16px on phones: iOS zooms the page into any field
            // smaller than that when it takes focus.
            className="max-h-28 flex-1 resize-none bg-transparent px-2 py-2 text-base text-ink placeholder:text-ink/35 focus:outline-none sm:text-sm"
          />
          <button
            onClick={() => run()}
            disabled={thinking || !text.trim()}
            aria-label="Send"
            className="press-key flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-deck disabled:opacity-35"
            style={{
              background: "var(--grad-transport)",
              boxShadow: "0 4px 14px rgba(242,102,44,0.4)",
            }}
          >
            <ArrowUp size={16} />
          </button>
        </div>
      </div>
    </>
  );

  const body = (
    <>
      {/* aurora — the "AI" signature, painted once */}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: AURORA }} />
      <PanelViews viewKey={nav.view} dir={nav.dir} onBack={nav.depth > 0 ? navPop : undefined}>
        {nav.view === "choose" ? (
          <Chooser
            // The chooser's keys lay down on opening; a pop back to it is the
            // push's own move, so they are simply there.
            enter={nav.dir === 0}
            reduce={reduce}
            onSurvey={() => navPush("survey")}
            onChat={() => navPush("chat")}
            onClose={close}
          />
        ) : nav.view === "survey" ? (
          <SurveyStart onBack={navPop} onStart={startSurvey} onClose={close} />
        ) : (
          chatView
        )}
      </PanelViews>
    </>
  );

  if (!desktop) {
    return (
      <BottomSheet
        open={open}
        onClose={close}
        label={LABEL}
        coverBar
        height="100dvh"
        className="relative"
        style={{ background: SURFACE }}
      >
        {body}
      </BottomSheet>
    );
  }

  return (
    <PanelBackHost open={open} onClose={close}>
      <Portal>
        <AnimatePresence>
          {open && (
            <motion.button
              key="scrim"
              type="button"
              tabIndex={-1}
              aria-label="Close the Selector"
              variants={scrimVariants(reduce)}
              initial="hidden"
              animate="show"
              exit="exit"
              onClick={close}
              className="fixed inset-0 z-modal cursor-default bg-deck/70"
            />
          )}
          {open && (
            /* Centring lives HERE, in flexbox, not on the panel: Motion writes
               the panel's `transform` to animate it, which would wipe a
               translate-based centring. */
            <div key="modal" className="pointer-events-none fixed inset-0 z-modal flex items-center justify-center p-6">
              <motion.div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={LABEL}
                {...sheet(reduce, false)}
                className="pointer-events-auto relative flex h-[min(88dvh,50rem)] w-[min(92vw,66rem)] flex-col overflow-hidden rounded-3xl border border-white/15 text-ink outline-none focus-visible:outline-none 2xl:h-[min(90dvh,56rem)] 2xl:w-[min(88vw,80rem)]"
                style={{
                  background: SURFACE,
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.2), 0 24px 70px rgba(0,0,0,0.55)",
                }}
              >
                {body}
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </Portal>
    </PanelBackHost>
  );
}

/** A quiet round icon key for the mastheads. */
function IconKey({
  onClick,
  label,
  title,
  children,
}: {
  onClick: () => void;
  label: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title}
      className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-ink/50 transition-colors duration-fast hover:bg-white/10 hover:text-ink active:bg-white/[0.06]"
    >
      {children}
    </button>
  );
}

/** The masthead the chooser and the survey's start share. */
function Masthead({ subtitle }: { subtitle: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className="flex h-9 w-9 items-center justify-center rounded-xl"
        style={{
          background: "var(--grad-transport)",
          boxShadow: "0 6px 18px rgba(242,102,44,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
        }}
      >
        <Sparkles size={16} className="text-deck" />
      </span>
      <div>
        <p className="text-sm font-black uppercase tracking-[0.2em] text-ink">The Selector</p>
        <p className="text-[10px] font-medium uppercase tracking-widest text-ink/40">{subtitle}</p>
      </div>
    </div>
  );
}

const CHOICE =
  "group press-key relative flex min-h-[11rem] flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border border-chrome-700/60 bg-deck-700/70 p-5 text-center shadow-key transition-[border-color,background-color,box-shadow,translate] duration-fast lg:min-h-[19rem] lg:gap-4 lg:p-9";

/**
 * Left / right choice before entering. flex-1 + my-auto on the grid: on
 * desktop the two choices sat at the top of an 800px panel with ~70% of it
 * empty beneath them; on a phone, under the masthead of a full-height sheet.
 */
function Chooser({
  enter,
  reduce,
  onSurvey,
  onChat,
  onClose,
}: {
  enter: boolean;
  reduce: Reduced;
  onSurvey: () => void;
  onChat: () => void;
  onClose: () => void;
}) {
  const item = useMemo(() => fadeUp(reduce, 8), [reduce]);
  const parent = useMemo(() => staggerParent(reduce, 4, 0.16), [reduce]);
  const initial = enter ? "hidden" : false;
  return (
    <div className="relative flex flex-1 flex-col p-5 sm:p-6">
      <div className="mb-1 flex items-start justify-between">
        <Masthead subtitle="Curated by DeepSeek" />
        <IconKey onClick={onClose} label="Close">
          <X size={16} />
        </IconKey>
      </div>
      <motion.div
        variants={parent}
        initial={initial}
        animate="show"
        className="my-auto lg:mx-auto lg:w-full lg:max-w-4xl"
      >
        <motion.p
          variants={item}
          initial={initial}
          className="mb-1 text-center text-lg font-black uppercase tracking-[0.12em] text-ink sm:text-xl"
        >
          How do you want to dig?
        </motion.p>
        <motion.p
          variants={item}
          initial={initial}
          className="mx-auto mb-5 max-w-xs text-center text-[11px] leading-relaxed text-ink/45"
        >
          Either way you get a stack of records to play, crate and export.
        </motion.p>
        <div className="grid grid-cols-2 gap-3 lg:gap-6">
          {/* No whileTap: Motion's tap scale under a finger misroutes touch
              clicks elsewhere in the app. The press is CSS (press-key). */}
          <motion.button
            variants={item}
            initial={initial}
            onClick={onSurvey}
            className={`${CHOICE} hover:border-sony/50 hover:bg-sony/[0.07]`}
          >
            <span
              className="pointer-events-none absolute -inset-8 opacity-0 transition-opacity duration-base group-hover:opacity-100"
              style={{ background: "radial-gradient(50% 50% at 50% 30%, rgba(242,102,44,0.25), transparent 70%)" }}
            />
            <span
              className="relative flex h-14 w-14 items-center justify-center rounded-2xl"
              style={{
                background: "var(--grad-transport)",
                boxShadow: "0 8px 22px rgba(242,102,44,0.4), inset 0 1px 0 rgba(255,255,255,0.35)",
              }}
            >
              <LayoutGrid size={24} className="text-deck" />
            </span>
            <span className="relative text-[13px] font-bold uppercase tracking-wide text-ink">Visual Survey</span>
            <span className="relative text-[10px] leading-snug text-ink/45">Tap images · no typing</span>
          </motion.button>
          <motion.button
            variants={item}
            initial={initial}
            onClick={onChat}
            className={`${CHOICE} hover:border-tps/50 hover:bg-tps/[0.07]`}
          >
            <span
              className="pointer-events-none absolute -inset-8 opacity-0 transition-opacity duration-base group-hover:opacity-100"
              style={{ background: "radial-gradient(50% 50% at 50% 30%, rgba(78,134,199,0.25), transparent 70%)" }}
            />
            <span
              className="relative flex h-14 w-14 items-center justify-center rounded-2xl"
              style={{
                background: "linear-gradient(135deg, #6f9fd6, #3f6ea8)",
                boxShadow: "0 8px 22px rgba(78,134,199,0.4), inset 0 1px 0 rgba(255,255,255,0.35)",
              }}
            >
              <MessagesSquare size={24} className="text-white" />
            </span>
            <span className="relative text-[13px] font-bold uppercase tracking-wide text-ink">Chat</span>
            <span className="relative text-[10px] leading-snug text-ink/45">Describe a mood in words</span>
          </motion.button>
        </div>
      </motion.div>
    </div>
  );
}

/**
 * The survey's door. The survey itself is the full-screen quiz the grid owns
 * (it re-tunes For You when it finishes), so this view says what it is and
 * hands over: Start closes the Selector and opens the quiz. Back returns to
 * the chooser, as it does from chat.
 */
function SurveyStart({ onBack, onStart, onClose }: { onBack: () => void; onStart: () => void; onClose: () => void }) {
  return (
    <div className="relative flex flex-1 flex-col p-5 sm:p-6">
      <div className="mb-1 flex items-start justify-between">
        <div className="flex items-center gap-1.5">
          <IconKey onClick={onBack} label="Back to the chooser">
            <ChevronLeft size={17} />
          </IconKey>
          <Masthead subtitle="Visual survey" />
        </div>
        <IconKey onClick={onClose} label="Close">
          <X size={16} />
        </IconKey>
      </div>
      <div className="my-auto flex flex-col items-center gap-3 px-2 text-center lg:gap-4">
        <span
          className="flex h-16 w-16 items-center justify-center rounded-3xl"
          style={{
            background: "var(--grad-transport)",
            boxShadow: "0 10px 30px rgba(242,102,44,0.45), inset 0 1px 0 rgba(255,255,255,0.4)",
          }}
        >
          <LayoutGrid size={26} className="text-deck" />
        </span>
        <p className="text-lg font-black uppercase tracking-[0.12em] text-ink sm:text-xl">Visual Survey</p>
        <p className="max-w-xs text-[11px] leading-relaxed text-ink/45">
          {QUIZ.length} quick picks, two pictures each — tap the one that feels like you. No typing. Your picks
          tune For You and the deck&rsquo;s colours.
        </p>
        <button
          type="button"
          data-dialog-autofocus
          onClick={onStart}
          className="press-key mt-2 flex h-11 items-center justify-center gap-2 rounded-xl px-6 text-[12px] font-black uppercase tracking-[0.18em] text-deck shadow-key"
          style={{ background: "var(--grad-transport)" }}
        >
          Start the survey
        </button>
      </div>
    </div>
  );
}

/**
 * One exchange rendered as chat: the user's words as a bubble, the Selector's
 * reply as signal chips + a results list with per-platform deep links.
 *
 * Memoised: typing in the composer re-renders the Selector, and that must not
 * reach every row of every answer. The rows read the player by id
 * (useTrackState), so a play, pause or skip re-renders the row it left and
 * the row it landed on, nothing else.
 */
const TurnBlock = memo(function TurnBlock({
  turn,
  isLast,
  onDropSignal,
  onCrateAll,
  registerBubble,
}: {
  turn: Turn;
  isLast: boolean;
  onDropSignal: (kind: "moods" | "genres" | "decades", value: string) => void;
  onCrateAll: (rs: Release[]) => void;
  registerBubble: (id: string, el: HTMLElement) => () => void;
}) {
  // Start at 12 and grow in 12s: it divides evenly into the two- and
  // three-column desktop grids, so the last row is never a lone orphan.
  const [visible, setVisible] = useState(12);
  const shown = turn.results.slice(0, visible);
  const reduce = useReducedMotion();
  // One variant object for every row — a fresh object per row would make
  // Motion re-evaluate the whole list on each render.
  const rowVariants = useMemo(() => fadeUp(reduce, 10), [reduce]);
  const listVariants = useMemo(() => staggerParent(reduce, shown.length), [reduce, shown.length]);
  // Every row plays this turn's whole ranked list as the queue — not just the
  // rows shown — so ⏭ walks on past the twelfth.
  const queue = useMemo<QueueInit>(
    () => ({ source: "selector", label: "SELECTOR", items: turn.results }),
    [turn.results]
  );
  const bubbleRef = useCallback((el: HTMLParagraphElement | null) => (el ? registerBubble(turn.id, el) : undefined), [
    registerBubble,
    turn.id,
  ]);
  const chips = [
    ...turn.signals.moods.map((v) => ({ kind: "moods" as const, v, color: "rgba(242,102,44,0.5)" })),
    ...turn.signals.genres.map((v) => ({ kind: "genres" as const, v, color: "rgba(78,134,199,0.5)" })),
    ...turn.signals.decades.map((v) => ({ kind: "decades" as const, v, color: "rgba(255,206,10,0.5)" })),
  ];

  return (
    <div className="mb-5">
      {/* the user's words */}
      <div className="mb-2.5 flex justify-end">
        <p
          ref={bubbleRef}
          data-selector-bubble=""
          className="max-w-[85%] rounded-2xl rounded-br-md border border-sony/25 bg-sony/[0.12] px-3.5 py-2 text-[13px] leading-relaxed text-ink"
        >
          {turn.prompt}
        </p>
      </div>

      {/* the selector's reply: signals, then matches */}
      {chips.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {chips.map(({ kind, v, color }) => (
            <button
              key={`${kind}-${v}`}
              onClick={() => isLast && onDropSignal(kind, v)}
              title={isLast ? `Drop “${v}” and re-curate` : v}
              className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ink/80 transition-colors duration-fast ${
                isLast ? "hover:border-white/40 hover:text-ink" : "opacity-70"
              }`}
              style={{ borderColor: color, backgroundColor: `${color.slice(0, 7)}1a` }}
            >
              {v}
            </button>
          ))}
        </div>
      )}

      {turn.results.length === 0 ? (
        <p className="rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3 text-[13px] text-ink/50">
          Nothing in the catalog matches that yet — try different words, a genre, or an era.
        </p>
      ) : (
        <>
          {/* A single column left most of a desktop panel empty. Results are a
              browsable set, so they get a grid: two columns once there's room,
              three on a large display. Each cell keeps the same internal layout
              that already fits a 390px phone, so nothing has to reflow. */}
          {/* Results arrive together, so they reveal together — staggered, which
              reads as the Selector laying cards down rather than the list
              blinking into existence. staggerParent shrinks the per-item delay
              as the list grows so twelve results still finish inside ~400ms;
              under reduced motion the variants don't move at all. */}
          <motion.div
            variants={listVariants}
            initial="hidden"
            animate="show"
            className="grid grid-cols-1 gap-1.5 lg:grid-cols-2 2xl:grid-cols-3"
          >
            {shown.map((r, i) => (
              <ResultRow key={r.id} release={r} index={i} queue={queue} variants={rowVariants} />
            ))}
          </motion.div>
          <div className="mt-2 flex items-center justify-between gap-2 px-1">
            {/* Say which stage produced this order. "Ranked" means the model
                actually judged these records; "DeepSeek" alone means it only
                read the request and the keyword scorer did the ordering. */}
            <p className="text-[10px] font-bold uppercase tracking-widest text-ink/35">
              {turn.results.length} match{turn.results.length === 1 ? "" : "es"} ·{" "}
              {turn.reranked ? (
                <span className="text-lcd/70">Ranked by DeepSeek</span>
              ) : turn.source === "llm" ? (
                "DeepSeek"
              ) : (
                "keyword match"
              )}
            </p>
            <div className="flex items-center gap-2">
              {turn.results.length > visible && (
                <button
                  onClick={() => setVisible((v) => v + 12)}
                  className="text-[10px] font-bold uppercase tracking-widest text-ink/50 hover:text-ink"
                >
                  +{Math.min(12, turn.results.length - visible)} more
                </button>
              )}
              {visible > 12 && (
                <button
                  onClick={() => setVisible(12)}
                  className="text-[10px] font-bold uppercase tracking-widest text-ink/35 hover:text-ink"
                >
                  Less
                </button>
              )}
              <button
                onClick={() => onCrateAll(turn.results)}
                className="rounded-full border border-lcd/40 bg-lcd/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-lcd"
              >
                + Crate all
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
});

/** One result: preview key, what the record is, where to find it, crate. */
const ResultRow = memo(function ResultRow({
  release: r,
  index,
  queue,
  variants,
}: {
  release: Release;
  index: number;
  queue: QueueInit;
  variants: ReturnType<typeof fadeUp>;
}) {
  const state = useTrackState(r.id);
  const { playFrom, toggle } = usePlayerActions();
  const isThis = state !== null;
  const links = PLATFORMS.filter((p) => r[p.key]);
  return (
    <motion.div
      variants={variants}
      className="press-surface group flex items-start gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-2.5 transition-colors duration-fast hover:border-white/15 hover:bg-white/[0.06] sm:gap-4 sm:p-3"
    >
      {/* 30-second preview. Always visible (a phone has no hover to reveal
          it), and it shows real transport state: pause while this row is
          playing, a spinner while its preview resolves. A row that is
          current toggles; any other plays this turn's list from here. */}
      <button
        onClick={() => (isThis ? toggle() : playFrom(queue, index))}
        aria-label={state === "playing" ? `Pause ${r.title}` : `Play a preview of ${r.title}`}
        aria-busy={state === "loading" || undefined}
        className="group/art relative h-16 w-16 flex-shrink-0 overflow-hidden rounded-xl sm:h-[88px] sm:w-[88px]"
      >
        <Artwork src={r.artwork_url} artist={r.artist} title={r.title} sizes="(min-width: 640px) 88px, 64px" />
        <span
          className={`absolute inset-0 flex items-center justify-center transition-colors duration-fast ${
            isThis ? "bg-deck/45" : "bg-deck/20 group-hover/art:bg-deck/50"
          }`}
        >
          {/* A key: it goes 1 px down into its well while the art is held. */}
          <span
            className={`press-key flex h-9 w-9 items-center justify-center rounded-full shadow-key group-active/art:shadow-keyed group-active/art:[translate:0_1px] ${
              isThis ? "bg-tps text-deck" : "bg-deck/80 text-ink ring-1 ring-ink/40"
            }`}
          >
            {state === "loading" ? (
              <Loader2 size={16} className="animate-spin motion-reduce:animate-none" />
            ) : state === "playing" ? (
              <Pause size={15} fill="currentColor" />
            ) : (
              <Play size={15} className="ml-0.5" fill="currentColor" />
            )}
          </span>
        </span>
      </button>

      {/* Everything that identifies the record — title, artist, what kind of
          release it is — plus the service links, in one column. Stacked, so on
          a 390px phone the title keeps its width and the icons WRAP rather
          than scroll, so none is ever unreachable. */}
      <div className="min-w-0 flex-1">
        <p
          className={`text-[15px] font-bold leading-tight sm:text-[17px] ${isThis ? "text-tps" : "text-ink"}`}
          style={{
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {r.title}
        </p>
        <p className="truncate text-[13px] font-medium text-ink/75">{r.artist}</p>
        <p className="mt-0.5 truncate text-[10px] font-bold uppercase tracking-[0.14em] text-ink/35">
          {r.type === "ep" ? "EP" : r.type}
          {r.release_date ? ` · ${r.release_date.slice(0, 4)}` : ""}
          {r.genre ? ` · ${r.genre}` : ""}
        </p>

        {/* Six services have to fit one line inside a ~200px text column on a
            390px phone: 28px + 6px gaps = 198px, back to 32px once there's room. */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {links.map((p) => (
            <a
              key={p.key}
              href={r[p.key] as string}
              target="_blank"
              rel="noopener noreferrer"
              title={`${r.artist} — ${r.title} on ${p.label}`}
              aria-label={`Find ${r.title} by ${r.artist} on ${p.label}`}
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border transition-opacity duration-fast hover:opacity-80 active:opacity-70 sm:h-8 sm:w-8 [&>svg]:h-[15px] [&>svg]:w-[15px] sm:[&>svg]:h-4 sm:[&>svg]:w-4"
              style={{ backgroundColor: `${p.color}1f`, borderColor: `${p.color}45`, color: p.color }}
            >
              <p.Icon />
            </a>
          ))}
        </div>
      </div>

      <CrateToggle release={r} />
    </motion.div>
  );
});

function CrateToggle({ release }: { release: Release }) {
  // Per id: a crate change re-renders only the rows whose membership changed.
  const { inList } = useCollectionMember(release.id);
  return (
    <button
      onClick={() => window.dispatchEvent(new CustomEvent("pulsar-crate-picker", { detail: release }))}
      aria-label="Add to a crate"
      className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-ink/20 text-ink/70 transition-colors duration-fast hover:border-white/50 active:bg-white/[0.06]"
    >
      <CrateIcon size={18} filled={inList} className="text-[#c08a4e]" />
    </button>
  );
}
