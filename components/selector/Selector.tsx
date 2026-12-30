"use client";

import { ChevronLeft, LayoutGrid, RotateCcw, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Artwork } from "@/components/Artwork";
import { CrateIcon } from "@/components/CrateIcon";
import { MiniPlayer } from "@/components/player/MiniPlayer";
import { usePlayerActions } from "@/components/player/PlayerProvider";
import { Portal } from "@/components/Portal";
import { getCrates, newCrate } from "@/lib/collection";
import { byKeyword, finder, whoIsAsking } from "@/lib/dig/context";
import { keepTalk, keptTalk } from "@/lib/dig/keep";
import type { Deed, TalkOptions } from "@/lib/dig/talk";
import { slim } from "@/lib/dig/talk";
import type { DigPlace } from "@/lib/dig/types";
import { onRequest, request } from "@/lib/events";
import { sheet, useReducedMotion, type SwapDir } from "@/lib/motion";
import { loadAiMode } from "@/lib/settings";
import type { Release } from "@/lib/types";
import { startStation } from "@/lib/station/store";
import { useAtHome } from "@/lib/useAtHome";
import { useDialog } from "@/lib/useDialog";
import { useIsDesktop } from "@/lib/useMediaQuery";
import { useScrollLock } from "@/lib/useScrollLock";
import { useSheetModule } from "@/lib/useSheetModule";
import { takeBack } from "@/lib/dig/take-back";
import type { AnswerActions } from "./Answer";
import { Composer, type ComposerHandle } from "./Composer";
import { Door, Prompts, SurveyDoor } from "./Door";
import { Thread } from "./Thread";
import { useCan, useHearing, useTalk } from "./useTalk";

/**
 * The Selector: the person behind the counter (lib/dig), on every page.
 *
 * A centred modal from lg up, and below it a sheet that covers the player, so
 * it carries a small one of its own. Inside, the door leads to the
 * conversation or to the survey; Back and Escape step back before they close.
 */

const LABEL = "Selector: find music by describing it";

type View = "door" | "talk" | "survey";

/** A view stack and the direction of its last move, for PanelViews. */
function usePanelNav() {
  const [nav, setNav] = useState<{ stack: View[]; dir: SwapDir }>({ stack: ["door"], dir: 0 });
  const push = useCallback((v: View) => setNav((n) => (n.stack.at(-1) === v ? n : { stack: [...n.stack, v], dir: 1 })), []);
  const pop = useCallback(() => setNav((n) => (n.stack.length > 1 ? { stack: n.stack.slice(0, -1), dir: -1 } : n)), []);
  /** Open on this, with the door behind it. */
  const start = useCallback((v: View) => setNav({ stack: v === "door" ? ["door"] : ["door", v], dir: 0 }), []);
  return { view: nav.stack.at(-1)!, depth: nav.stack.length - 1, dir: nav.dir, push, pop, start };
}

const KEYWORD_PROMPTS = ["Dreamy chillwave for a late-night drive", "Energetic 90s hip-hop for the gym", "Melancholic indie for a rainy day", "Euphoric house to dance to"];
const promptsFor = (crates: number) => [
  "A ten-song tape for the last bus home",
  crates ? "What do my crates say about me?" : "One record for somebody who thinks they don’t like jazz",
  "Songs built on old gospel records",
  "Something I’d never pick for myself",
];
const ABOUT_PROMPTS = ["What’s the story of this record?", "What is it built from, and what was built from it?", "What would you play straight after it?"];
const CRATE_PROMPTS = ["Put it in an order that flows", "What’s missing from it?", "What does it say about me?"];

/** What they brought to the counter: a record, or one of their crates. */
type About = { release: Release; facts?: string[] } | { crate: string };
const nameOf = (a: About) => ("crate" in a ? a.crate : a.release.title);

export function Selector() {
  const [open, setOpen] = useState(false);
  const { view, depth, dir, push, pop, start } = usePanelNav();
  const reduce = useReducedMotion();
  const desktop = useIsDesktop();
  const mod = useSheetModule();
  const router = useRouter();
  const atHome = useAtHome();
  const actions = usePlayerActions();
  const { playFrom } = actions;
  const can = useCan(open);
  const [hearing, ear] = useHearing();
  const [about, setAbout] = useState<About | null>(null);
  /** They have only just brought it, and haven't said what they want to know. */
  const [brought, setBrought] = useState(false);
  const [over, setOver] = useState(false);
  /* One for each view: while one slides out for the other, both are here. */
  const atDoor = useRef<ComposerHandle>(null);
  const inTalk = useRef<ComposerHandle>(null);

  const modalOpen = open && desktop && mod !== null;
  useScrollLock(modalOpen);
  const dialogRef = useDialog<HTMLDivElement>(modalOpen, { modal: true });
  const close = useCallback(() => setOpen(false), []);

  const go = useCallback(
    (place: DigPlace) => {
      setOpen(false);
      if (place === "quests") return request("pulsar-open-quests");
      if (place === "crates") return atHome(() => request("pulsar-open-crate", "playlist"));
      router.push(place === "room" ? "/listen" : `/${place}`);
    },
    [atHome, router]
  );

  const options: TalkOptions = {
    context: () => ({
      ...whoIsAsking(hearing.current, about && "crate" in about ? about.crate : undefined),
      ...(about && "release" in about ? { about: { ...slim(about.release), facts: about.facts } } : {}),
    }),
    find: finder(() => [...(about && "release" in about ? [about.release] : []), ...(hearing.current ? [hearing.current] : []), ...talk.exchanges.flatMap((x) => x.sets.flatMap((s) => s.picks.map((p) => p.release)))]),
    act: ({ act }) => {
      if (act.kind === "play") playFrom({ source: "selector", label: "SELECTOR", items: act.records }, 0);
      else if (act.kind === "station") startStation(act.records[0], actions);
      else if (act.kind === "crate") return newCrate(act.name, act.records).id;
      // After its answer has been seen to say so.
      else setTimeout(() => go(act.place), 900);
    },
    fallback: byKeyword,
  };
  const { talk, exchanges, busy } = useTalk(options, keptTalk);
  // Kept once each answer is in, not at every word of it.
  useEffect(() => {
    if (!busy) keepTalk(exchanges);
  }, [busy, exchanges]);

  const ask = useCallback(
    (text: string, o?: { picture?: string; deep?: boolean }) => {
      push("talk");
      setBrought(false);
      void talk.ask(text, o);
    },
    [push, talk]
  );

  useEffect(
    () =>
      onRequest("pulsar-ai-activate", () => {
        // A conversation that is going is what they came back for. Otherwise the
        // menu's "Selector starts with" has the say.
        start(talk.exchanges.length ? "talk" : loadAiMode() === "survey" ? "survey" : "door");
        setOpen(true);
      }),
    [start, talk]
  );
  useEffect(
    () =>
      onRequest("pulsar-ai-ask", (question) => {
        start("talk");
        setOpen(true);
        if (typeof question === "string") return void talk.ask(question);
        setAbout("crate" in question ? { crate: question.crate } : { release: question.about, facts: question.facts });
        setBrought(true);
      }),
    [start, talk]
  );

  const on = useMemo<AnswerActions>(
    () => ({
      onAsk: (q) => ask(q),
      onOpen: (r) => {
        setOpen(false);
        atHome(() => request("pulsar-open-release", r));
      },
      onOpenCrate: (crate) => {
        setOpen(false);
        atHome(() => request("pulsar-open-crate", crate ? { crate } : "playlist"));
      },
      onAgain: () => void talk.again(),
      onUndo: (id: number, deed: Deed) => {
        takeBack(deed);
        talk.undo(id, deed);
      },
    }),
    [ask, atHome, talk]
  );

  if (!mod) return ear;
  const { BottomSheet, PanelBackHost, PanelViews, scrimVariants } = mod;

  const crates = open && view !== "survey" ? getCrates().filter((c) => c.releases.length).length : 0;
  const write = (door: boolean) => (
    <Composer
      ref={door ? atDoor : inTalk}
      can={can}
      busy={busy}
      // A phone's keyboard would cover the choices before they're read.
      autoFocus={!door || desktop}
      placeholder={door ? "A mood, a place, a memory, a year…" : exchanges.length ? "Slower, older, more like the third one…" : "Ask anything about it…"}
      onSend={ask}
      onStop={() => talk.stop()}
    />
  );

  const aboutPrompts = about && "crate" in about ? CRATE_PROMPTS : ABOUT_PROMPTS;
  const conversation = (
    <>
      <div className="panel-head">
        <button type="button" onClick={pop} aria-label="Back" className="panel-key">
          <ChevronLeft size={20} aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="panel-title leading-tight">The Selector</h2>
          {can && <p className="text-[13px] leading-tight text-ink/75">{can.on ? `Answers by ${can.name}` : "Matching by keyword"}</p>}
        </div>
        <button type="button" onClick={() => push("survey")} aria-label="Switch to the picture quiz" title="Picture quiz" className="panel-key">
          <LayoutGrid size={18} aria-hidden />
        </button>
        {exchanges.length > 0 && (
          <button
            type="button"
            onClick={() => {
              talk.reset();
              setAbout(null);
            }}
            aria-label="Start the conversation over"
            title="Start over"
            className="panel-key"
          >
            <RotateCcw size={17} aria-hidden />
          </button>
        )}
        <button type="button" onClick={close} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>

      <Thread exchanges={exchanges} on={on}>
        <div className="mx-auto flex h-full max-w-2xl flex-col justify-center py-6">
          <p className="font-wide text-[26px] font-light leading-[1.1] tracking-[-0.035em] sm:text-[34px]">{about ? `Ask about ${nameOf(about)}` : "What should the room sound like?"}</p>
          <Prompts list={about ? aboutPrompts : can?.on ? promptsFor(crates) : KEYWORD_PROMPTS} onAsk={(q) => ask(q)} className="mt-5" />
        </div>
      </Thread>

      <div className="dig-foot">
        <MiniPlayer />
        {/* Brought to a conversation that was already going: the questions, in one line. */}
        {about && brought && exchanges.length > 0 && !busy && can?.on && (
          <div className="scrollbar-none flex gap-2 overflow-x-auto pb-1 pt-1.5">
            {aboutPrompts.map((q) => (
              <button key={q} type="button" onClick={() => ask(q)} className="deck-key press-key h-10 flex-none px-4 text-[14px]">
                {q}
              </button>
            ))}
          </div>
        )}
        {about && (
          <p className="dig-about">
            <span>
              {"crate" in about ? (
                <CrateIcon size={20} filled className="m-1 text-peach" />
              ) : (
                <Artwork src={about.release.artwork_url} artist={about.release.artist} title={about.release.title} genre={about.release.genre} sizes="28px" />
              )}
            </span>
            <span className="truncate">
              About <b>{nameOf(about)}</b>
            </span>
            <button type="button" onClick={() => setAbout(null)} aria-label={`Stop asking about ${nameOf(about)}`}>
              <X size={15} aria-hidden />
            </button>
          </p>
        )}
        {write(false)}
      </div>
    </>
  );

  const body = (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!can?.picture || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setOver(false)}
      onDrop={(e) => {
        const dropped = [...e.dataTransfer.files].find((f) => f.type.startsWith("image/"));
        if (!can?.picture || !dropped) return;
        e.preventDefault();
        setOver(false);
        (view === "door" ? atDoor : inTalk).current?.take(dropped);
      }}
    >
      {ear}
      <PanelViews viewKey={view} dir={dir} onBack={depth > 0 ? pop : undefined}>
        {view === "door" ? (
          <Door
            enter={dir === 0}
            reduce={reduce}
            composer={write(true)}
            prompts={can?.on ? promptsFor(crates) : KEYWORD_PROMPTS}
            onAsk={(q) => ask(q)}
            onPicture={can?.picture ? () => atDoor.current?.pick() : null}
            onSurvey={() => push("survey")}
            onClose={close}
          />
        ) : view === "survey" ? (
          <SurveyDoor
            onBack={pop}
            onStart={() => {
              setOpen(false);
              atHome(() => request("pulsar-retake-quiz", undefined));
            }}
            onClose={close}
          />
        ) : (
          conversation
        )}
      </PanelViews>
      {over && <p className="dig-drop">Let go, and it’ll have a look</p>}
    </div>
  );

  if (!desktop) {
    return (
      <BottomSheet open={open} onClose={close} label={LABEL} coverBar height="100dvh" className="relative">
        {body}
      </BottomSheet>
    );
  }
  return (
    <PanelBackHost open={open} onClose={close}>
      <Portal>
        <AnimatePresence>
          {open && (
            <motion.button key="scrim" type="button" tabIndex={-1} aria-label="Close the Selector" variants={scrimVariants(reduce)} initial="hidden" animate="show" exit="exit" onClick={close} className="fixed inset-0 z-modal cursor-default bg-deck/70" />
          )}
          {open && (
            /* Centring lives here, in flexbox, not on the panel: Motion writes
               the panel's `transform` to animate it. */
            <div key="modal" className="pointer-events-none fixed inset-0 z-modal flex items-center justify-center p-6">
              <motion.div ref={dialogRef} role="dialog" aria-modal="true" aria-label={LABEL} {...sheet(reduce, false)} className="dig-panel panel-sky pointer-events-auto">
                {body}
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </Portal>
    </PanelBackHost>
  );
}
