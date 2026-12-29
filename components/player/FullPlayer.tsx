"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { AnimatePresence, animate, motion, useDragControls, useIsPresent, useMotionValue, type MotionValue, type Variants } from "motion/react";
import { ChevronDown, Ellipsis, Heart, ListMusic, Repeat1, Shuffle } from "lucide-react";
import { AudioEngine } from "@/lib/audio-engine";
import { serviceLabel } from "@/lib/connect/store";
import { request } from "@/lib/events";
import { springTiming } from "@/lib/flipGrid";
import { DUR, EASE, SPRING, useReducedMotion } from "@/lib/motion";
import { usePlatter } from "@/lib/physics";
import { baseId } from "@/lib/queue";
import { playSfx } from "@/lib/sfx";
import { toggleFavorite } from "@/lib/collection";
import type { Release } from "@/lib/types";
import { useAtHome } from "@/lib/useAtHome";
import { afterClose } from "@/lib/useBackClose";
import { useCollectionState } from "@/lib/useCollectionState";
import { useDialog } from "@/lib/useDialog";
import { useScrollLock } from "@/lib/useScrollLock";
import { Artwork } from "../Artwork";
import { CrateIcon } from "../CrateIcon";
import { Portal } from "../Portal";
import { shouldDismiss, usePanelBack } from "../ui/Sheet";
import { swapDirFor } from "./NowPlayingTitle";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";
import { QueuePanel } from "./QueuePanel";
import { Clock, Scrubber } from "./Scrubber";
import { Elsewhere, TrackMenu, Whence, useAbout } from "./TrackMenu";
import { TransportKeys } from "./TransportKeys";
import "./full.css";

/**
 * What is playing, with a phone's whole screen to itself. The sleeve lifts out
 * of the bar and the record slides out of it and turns; draw a finger across it
 * for the next one, or down to put it away. What to do about it is one row of
 * keys, and everything rarer is behind "More".
 */
export function FullPlayer({
  open,
  onClose,
  lift,
  onVisualise,
}: {
  open: boolean;
  onClose: () => void;
  /** The bar's cover, which it grows out of. */
  lift: RefObject<HTMLElement | null>;
  onVisualise: (byKeys: boolean) => void;
}) {
  const { current } = usePlayerState();
  return (
    <Portal>
      <AnimatePresence>
        {open && current && <Screen key="full" current={current} onClose={onClose} lift={lift} onVisualise={onVisualise} />}
      </AnimatePresence>
    </Portal>
  );
}

const SWIPE_PX = 64;

function Screen({
  current,
  onClose,
  lift,
  onVisualise,
}: {
  current: Release;
  onClose: () => void;
  lift: RefObject<HTMLElement | null>;
  onVisualise: (byKeys: boolean) => void;
}) {
  const { playing, loading, error, shuffle, mode, queue, service, lastMove } = usePlayerState();
  const actions = usePlayerActions();
  const { fav, inList } = useCollectionState(current.id);
  const atHome = useAtHome();
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const [over, setOver] = useState<"more" | "queue" | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const moreKey = useRef<HTMLButtonElement>(null);
  const queueKey = useRef<HTMLButtonElement>(null);
  const onStation = queue?.source === "station";

  useScrollLock(present);
  const root = useDialog<HTMLDivElement>(present, { modal: true });
  const { back, entry } = usePanelBack(present, onClose);
  // Back and Escape put away what is over it first.
  useEffect(() => (over ? back.push(() => setOver(null)) : undefined), [over, back]);

  // Down puts it away; across is the next one or the last. Whichever it starts
  // as, it stays.
  const y = useMotionValue(0);
  const x = useMotionValue(0);
  const drag = useDragControls();
  const from = useRef<{ id: number; x: number; y: number; way: "x" | "y" | null } | null>(null);
  const hold = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.isPrimary && !(e.target as Element).closest("button, a")) from.current = { id: e.pointerId, x: e.clientX, y: e.clientY, way: null };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const f = from.current;
      if (!f || f.id !== e.pointerId) return;
      const [dx, dy] = [e.clientX - f.x, e.clientY - f.y];
      if (!f.way) {
        if (Math.hypot(dx, dy) < 8) return;
        f.way = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        if (f.way === "y") drag.start(e);
        else e.currentTarget.setPointerCapture(e.pointerId);
      }
      if (f.way === "x") x.set(dx * 0.8);
    },
    onPointerUp: (e: React.PointerEvent) => done(e, true),
    onPointerCancel: (e: React.PointerEvent) => done(e, false),
  };
  function done(e: React.PointerEvent, counts: boolean) {
    const f = from.current;
    if (!f || f.id !== e.pointerId) return;
    from.current = null;
    if (f.way !== "x") return;
    const dx = e.clientX - f.x;
    void animate(x, 0, reduced ? { duration: 0 } : SPRING);
    if (!counts || Math.abs(dx) < SWIPE_PX) return;
    playSfx("key");
    if (dx < 0) actions.next();
    else actions.previous();
  }

  const key = (act: (e: React.MouseEvent) => void) => (e: React.MouseEvent) => {
    playSfx("key");
    act(e);
  };
  const about = useAbout(current);
  const wrong = error && !loading ? error : null;

  return (
    <motion.div
      className="np-full"
      initial={{ opacity: reduced ? 0 : 1 }}
      animate={{ opacity: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: DUR.instant } } : { transform: "translateY(100%)", transition: SPRING }}
    >
      {entry}
      <motion.div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-label={`Now playing: ${current.title} by ${current.artist}`}
        className="np-full-page"
        style={{ y }}
        drag="y"
        dragControls={drag}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 1 }}
        onDragEnd={(_, info) => shouldDismiss(info.offset.y, info.velocity.y, window.innerHeight) && onClose()}
      >
        <Glow key={current.id} release={current} />

        <header className="np-full-head" {...hold}>
          <button type="button" onClick={onClose} aria-label="Put the player back" className="panel-key" data-dialog-autofocus="">
            <ChevronDown size={24} aria-hidden />
          </button>
          <Whence className="min-w-0 flex-1 text-center text-[14px] text-ink/75" />
          <button ref={moreKey} type="button" onClick={key(() => setOver("more"))} aria-label="More" aria-expanded={over === "more"} className="panel-key">
            <Ellipsis size={22} aria-hidden />
          </button>
        </header>

        <div className="np-full-stage" {...hold}>
          {service === "youtube_music" ? (
            <VideoPlace />
          ) : (
            <>
              <Light playing={playing} />
              <BigRecord release={current} playing={playing} dir={swapDirFor(lastMove)} x={x} lift={lift} />
            </>
          )}
        </div>

        <div className="np-full-desk">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="np-full-title">{current.title}</h2>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  afterClose(() => atHome(() => request("pulsar-open-release", { ...current, id: baseId(current.id) })));
                }}
                aria-label={`${current.artist}. Open the record`}
                className="reach block max-w-full truncate text-left text-[17px] leading-6 text-ink/80"
              >
                {current.artist}
              </button>
            </div>
            <button
              type="button"
              onClick={key(() => toggleFavorite(current))}
              aria-label={fav ? "Remove from favorites" : "Add to favorites"}
              aria-pressed={fav}
              className="np-util press-key -mr-2 flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full"
            >
              <Heart size={23} className={fav ? "fill-rose text-rose" : ""} aria-hidden />
            </button>
          </div>

          {wrong ? (
            <div className="np-full-about">
              <p role="status" className="text-butter">{wrong}</p>
              <Elsewhere release={current} />
            </div>
          ) : (
            <p className="np-full-about">
              {about.song && <span className="text-ink">{about.song}. </span>}
              {about.more ?? current.curator_note}
            </p>
          )}

          <div>
            <Scrubber place="wide" scrub={scrub} setScrub={setScrub} />
            <div className="-mt-1 flex items-center justify-between text-[13.5px] tabular-nums text-ink/70">
              <span className="[&>span]:text-left"><Clock scrub={scrub} /></span>
              <button type="button" onClick={() => request("pulsar-open-services", null)} className="reach flex items-center gap-2 rounded-full px-2 text-ink/80">
                <span className={`h-2 w-2 rounded-full ${service ? "bg-aqua" : "bg-chrome-500"}`} aria-hidden />
                {service ? serviceLabel(service) : "Hear the whole song"}
              </button>
              <Clock whole />
            </div>
          </div>

          <TransportKeys variant="full" className="self-center" />

          <div className="np-full-keys">
            <button
              type="button"
              onClick={key(() => !onStation && actions.toggleShuffle())}
              aria-label="Shuffle"
              aria-pressed={shuffle && !onStation}
              aria-disabled={onStation || undefined}
              className={`np-util press-key ${onStation ? "opacity-40" : ""}`}
            >
              <Shuffle size={21} aria-hidden />
            </button>
            <button type="button" onClick={key(() => actions.setMode(mode === "loop" ? "cont" : "loop"))} aria-label="Repeat this one" aria-pressed={mode === "loop"} className="np-util press-key">
              <Repeat1 size={22} aria-hidden />
            </button>
            <button
              type="button"
              onClick={key(() => request("pulsar-crate-picker", current))}
              aria-label={inList ? "In your crate. Change it" : "Add to your crate"}
              data-crate-target="5"
              data-on={inList || undefined}
              className="np-util press-key"
            >
              <CrateIcon size={23} filled={inList} />
            </button>
            <button type="button" onClick={key((e) => (actions.ensureGraph(), onVisualise(e.detail === 0)))} aria-label="Visualise" className="np-util press-key">
              <span className="np-full-eq" data-playing={playing} aria-hidden>
                <i /><i /><i /><i />
              </span>
            </button>
            <button ref={queueKey} type="button" onClick={key(() => setOver("queue"))} aria-label="Up next" aria-expanded={over === "queue"} data-queue-key className="np-util press-key">
              <ListMusic size={22} aria-hidden />
            </button>
          </div>
        </div>

        <AnimatePresence>
          {over && (
            <motion.div
              key="scrim"
              data-bar-scrim
              aria-hidden
              className="np-scrim absolute inset-0"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: DUR.instant }}
              onClick={() => setOver(null)}
            />
          )}
          {over === "more" && <More key="more" current={current} inCrate={inList} opener={moreKey} close={() => setOver(null)} leave={onClose} />}
          {over === "queue" && <QueuePanel key="queue" place="page" focus opener={queueKey} onClose={() => setOver(null)} />}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

/** Everything there is no key for. Whatever leads somewhere else puts the player away as well. */
function More({ current, inCrate, opener, close, leave }: { current: Release; inCrate: boolean; opener: RefObject<HTMLElement | null>; close: () => void; leave: () => void }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const menu = ref.current;
    const key = opener.current;
    menu?.querySelector<HTMLElement>("button")?.focus();
    return () => {
      if (menu?.contains(document.activeElement)) key?.focus();
    };
  }, [opener]);
  return (
    <motion.div
      ref={ref}
      role="group"
      aria-label="Track options"
      className="np-menu np-full-over overflow-y-auto overscroll-contain pt-2"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0, transition: reduced ? { duration: DUR.instant } : SPRING }}
      exit={{ opacity: 0, transition: { duration: DUR.instant } }}
    >
      <TrackMenu current={current} inCrate={inCrate} brief close={close} leave={leave} />
    </motion.div>
  );
}

const FAR = 0.62;
const across: Variants = {
  hidden: (dir: number) => ({ opacity: 0, x: `${dir * FAR * 100}%`, rotate: dir * 3 }),
  show: { opacity: 1, x: "0%", rotate: 0, transition: SPRING },
  exit: (dir: number) => ({ opacity: 0, x: `${-dir * FAR * 100}%`, rotate: -dir * 3, transition: { duration: DUR.fast, ease: EASE.in } }),
};
const still: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: DUR.instant } },
  exit: { opacity: 0, transition: { duration: DUR.instant } },
};

/**
 * YouTube's own picture has to be seen for as long as it plays, with nothing on
 * top of it (lib/connect/youtube.ts), so here it has the sleeve's place. What
 * comes up over the player stops short of `--video-b`, where it ends.
 */
function VideoPlace() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const page = el.closest<HTMLElement>(".np-full-page")!;
    const html = document.documentElement;
    let here = true;
    const measure = () => html.style.setProperty("--video-b", `${Math.round(el.getBoundingClientRect().bottom - page.getBoundingClientRect().top)}px`);
    const watch = new ResizeObserver(measure);
    watch.observe(page);
    watch.observe(el);
    void import("@/lib/connect").then((m) => here && m.setVideoSlot(el));
    return () => {
      here = false;
      watch.disconnect();
      html.style.removeProperty("--video-b");
      void import("@/lib/connect").then((m) => m.setVideoSlot(null, el));
    };
  }, []);
  return <div ref={ref} className="np-full-video" />;
}

/** The sleeve, and the record that comes out of it to play. */
function BigRecord({ release, playing, dir, x, lift }: { release: Release; playing: boolean; dir: number; x: MotionValue<number>; lift: RefObject<HTMLElement | null> }) {
  const reduced = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const turning = useRef<HTMLSpanElement>(null);
  usePlatter(turning, playing);

  // It grows out of the bar's own cover: same picture, same corner of the screen.
  useLayoutEffect(() => {
    const el = box.current;
    const small = lift.current?.querySelector(".np-cover")?.getBoundingClientRect();
    const big = el?.querySelector(".np-full-sleeve")?.getBoundingClientRect();
    if (!el || !small?.width || !big?.width || reduced || typeof el.animate !== "function") return;
    const { easing, ms } = springTiming();
    el.animate(
      [{ transform: `translate(${small.x - big.x}px, ${small.y - big.y}px) scale(${small.width / big.width})` }, { transform: "none" }],
      { duration: ms, easing }
    );
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <motion.div style={{ x }} className="np-full-swipe">
      <div ref={box} className="np-full-record" data-out={playing || undefined}>
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <motion.div key={release.id} custom={dir} variants={reduced ? still : across} initial="hidden" animate="show" exit="exit" className="absolute inset-0" data-cover-of={release.id}>
            <span className="np-full-disc" aria-hidden>
              <span ref={turning} className="np-full-turn">
                <span className="np-full-label">
                  <Artwork src={release.artwork_url} artist={release.artist} title={release.sleeve_title ?? release.title} genre={release.genre} sizes="120px" />
                </span>
              </span>
            </span>
            <span className="np-full-sleeve">
              <Artwork src={release.artwork_url} artist={release.artist} title={release.sleeve_title ?? release.title} genre={release.genre} sizes="(max-width: 767px) 90vw, 460px" priority />
            </span>
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

/**
 * The sleeve's own colours, let out into the room. Blurred once and left alone:
 * anything that moves a blur has it done again every frame, and it halved the
 * frame rate.
 */
function Glow({ release }: { release: Release }) {
  return (
    <div className="np-full-glow" aria-hidden>
      <div>
        <div>
          <Artwork src={release.artwork_url} artist={release.artist} title={release.sleeve_title ?? release.title} genre={release.genre} sizes="120px" />
        </div>
      </div>
    </div>
  );
}

/** A plain soft light behind the sleeve, breathing with the song. */
function Light({ playing }: { playing: boolean }) {
  const { getSound } = usePlayerActions();
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || !playing) return;
    const engine = new AudioEngine({ bands: 3 });
    let raf = 0;
    let last = performance.now();
    let lit = 0;
    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      const f = engine.update(getSound(), (now - last) / 1000, true);
      last = now;
      const want = Math.min(1, (f.bands[0] ?? 0) * 0.6 + f.kick * 0.7);
      lit += (want - lit) * (want > lit ? 0.4 : 0.07);
      el.style.opacity = (lit * 0.8).toFixed(3);
      el.style.transform = `scale(${(0.94 + lit * 0.1).toFixed(4)})`;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      el.style.opacity = "";
      el.style.transform = "";
    };
  }, [playing, reduced, getSound]);
  return <div ref={ref} className="np-full-light" aria-hidden />;
}
