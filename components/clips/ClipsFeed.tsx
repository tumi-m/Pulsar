"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronDown, ChevronUp } from "lucide-react";
import { usePlayerActions, usePlayerState } from "@/components/player/PlayerProvider";
import { VideoPlace } from "@/components/player/VideoPlace";
import { buildFeed, flipClip, recordClip, type Channel, type Clip, type FlipSeed } from "@/lib/clips/feed";
import { getFavorites, getPlaylist } from "@/lib/collection";
import { lazyPanel } from "@/lib/lazyPanel";
import { useReducedMotion } from "@/lib/motion";
import type { QueueInit } from "@/lib/queue";
import { learnedProfile, loadProfile } from "@/lib/taste";
import type { Release } from "@/lib/types";
import { ClipView } from "./ClipView";
import { useSpace } from "./useSpace";

const ClipChat = lazyPanel(() => import("./ClipChat").then((m) => m.ClipChat));
const ClipShare = lazyPanel(() => import("./ClipShare").then((m) => m.ClipShare));

const CHANNELS: { id: Channel; label: string; hint: string }[] = [
  { id: "all", label: "For you", hint: "Records, samples and a guess now and then" },
  { id: "flips", label: "Samples", hint: "The record it came from, then the song" },
  { id: "guess", label: "By ear", hint: "Name it from thirty seconds" },
];

/** A flip plays its source for this long before the song comes in. */
export const FLIP_AFTER_S = 10;

/** This long without a scroll, and the feed is at rest. */
const REST_MS = 140;

const noSubscribe = () => () => {};
/** New every visit; the server has no idea, so the feed is drawn once we're in the browser. */
let visit: string | null = null;
const visitSeed = () => (visit ??= String(Math.random()));

interface Spot {
  clip: number;
  release: Release;
  at?: number;
}
/** The feed as the player sees it: a flip is two songs, everything else is one. */
export function spotsOf(clips: readonly Clip[]): { spots: Spot[]; first: number[] } {
  const spots: Spot[] = [];
  const first: number[] = [];
  clips.forEach((c, i) => {
    first.push(spots.length);
    if (c.kind === "flip") spots.push({ clip: i, release: c.source, at: c.at?.[1] }, { clip: i, release: c.release, at: c.at?.[0] });
    else spots.push({ clip: i, release: c.release });
  });
  return { spots, first };
}

export function ClipsFeed({ pool, flips }: { pool: readonly Release[]; flips: readonly FlipSeed[] }) {
  const seed = useSyncExternalStore(noSubscribe, visitSeed, () => null);
  const [channel, setChannel] = useState<Channel>("all");
  const clips = useMemo(() => {
    if (!seed) return [];
    const profile = learnedProfile(loadProfile(), getFavorites(), getPlaylist());
    const feed = buildFeed({ pool, flips, profile, seed, channel });
    // A clip somebody sent comes first.
    const want = channel === "all" ? new URLSearchParams(window.location.search).get("c") : null;
    if (!want) return feed;
    const sent: Clip | undefined =
      feed.find((c) => c.key === want) ??
      flips.map(flipClip).find((c) => c.key === want) ??
      pool.filter((r) => `r:${r.id}` === want).map(recordClip)[0];
    return sent ? [sent, ...feed.filter((c) => c.key !== want && !(sent.kind === "record" && c.release.id === sent.release.id))] : feed;
  }, [seed, channel, pool, flips]);

  return (
    <div className="clips" data-ready={seed ? "" : undefined}>
      <h1 className="sr-only">Clips</h1>
      <header className="clips-top">
        <Link href="/" className="clips-back press-key" aria-label="Back to Pulsar">
          <ArrowLeft size={22} strokeWidth={1.9} aria-hidden />
        </Link>
        <div className="clips-channels" role="group" aria-label="What to play">
          {CHANNELS.map((c) => (
            <button key={c.id} type="button" aria-pressed={channel === c.id} onClick={() => setChannel(c.id)} className="clips-channel press-key" title={c.hint}>
              {c.label}
            </button>
          ))}
        </div>
      </header>
      {clips.length > 0 && <Feed key={channel} clips={clips} pool={pool} flips={flips} />}
    </div>
  );
}

function Feed({ clips, pool, flips }: { clips: readonly Clip[]; pool: readonly Release[]; flips: readonly FlipSeed[] }) {
  const reduced = Boolean(useReducedMotion());
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const space = useSpace(canvas, clips, reduced);
  const [active, setActive] = useState(0);
  /** The listener has touched something, so the browser will let a clip make a sound. */
  const [armed, setArmed] = useState(() => navigator.userActivation?.hasBeenActive ?? false);
  const [chat, setChat] = useState(false);
  const [share, setShare] = useState(false);
  const { current, queue, service } = usePlayerState();
  const { playFrom, stop } = usePlayerActions();
  const { spots, first } = useMemo(() => spotsOf(clips), [clips]);
  const init = useMemo<QueueInit>(
    () => ({ source: "clips", label: "CLIPS", items: spots.map((s) => s.release), mode: "cont", unseen: clips.flatMap((c) => (c.kind === "guess" ? c.release.id : [])) }),
    [clips, spots]
  );
  /** The spot this feed last asked the player for. */
  const asked = useRef(-1);
  const playSpot = useCallback(
    (i: number) => {
      if (!spots[i]) return;
      asked.current = i;
      playFrom(init, i, spots[i].at);
    },
    [init, playFrom, spots]
  );

  /** Which spot is on the player, when it is playing this feed. */
  const spot = queue?.source === "clips" && current && spots[queue.pos - 1]?.release.id === current.id ? queue.pos - 1 : -1;

  const activeRef = useRef(0);
  /** Where the feed is gliding to, until it gets there or a hand takes over. */
  const aim = useRef<number | null>(null);
  const rest = useRef(0);
  const settle = useRef(() => {});
  useEffect(() => () => clearTimeout(rest.current), []);
  const goTo = useCallback(
    (i: number) => {
      const el = scroller.current;
      if (!el || i < 0 || i >= clips.length) return;
      aim.current = i;
      const send = () => el.scrollTo({ top: i * el.clientHeight, behavior: reduced ? "instant" : "smooth" });
      // At rest somewhere other than where it was sent: the browser ignores
      // being sent to where it already is, and carries on with the glide before
      // that. So it is sent again, until it is there or a hand takes over.
      let tries = 0;
      const look = () => {
        if (aim.current !== i) return;
        if (Math.abs(el.scrollTop / Math.max(1, el.clientHeight) - i) < 0.02 || ++tries > 12) return void (aim.current = null);
        send();
        rest.current = window.setTimeout(look, REST_MS);
      };
      settle.current = look;
      send();
      clearTimeout(rest.current);
      rest.current = window.setTimeout(look, REST_MS);
    },
    [clips.length, reduced]
  );

  /** One on, one back: from where it is going, so two quick presses are two steps. */
  const step = useCallback(
    (by: 1 | -1) => {
      const el = scroller.current;
      if (el) goTo((aim.current ?? Math.round(el.scrollTop / Math.max(1, el.clientHeight))) + by);
    },
    [goTo]
  );

  // Swiped to: its sound starts once it has settled, not for every one passed on the way.
  const spotRef = useRef(-1);
  useEffect(() => {
    activeRef.current = active;
    spotRef.current = spot;
  });
  useEffect(() => {
    if (!armed) return;
    if (spots[spotRef.current]?.clip === active) return;
    const t = setTimeout(() => playSpot(first[active]), 160);
    return () => clearTimeout(t);
  }, [active, armed, first, playSpot, spots]);

  // The player moved on by itself, or from the lock screen: the feed follows.
  // Only when it moves: more clips being dealt is no reason to go anywhere, and
  // nor is the sound of a clip already swiped past, started late.
  const lastSpot = useRef(-1);
  useEffect(() => {
    if (spot === lastSpot.current) return;
    lastSpot.current = spot;
    const own = spot === asked.current;
    if (own) asked.current = -1;
    const clip = spots[spot]?.clip;
    if (own || clip === undefined || clip === activeRef.current || aim.current !== null) return;
    goTo(clip);
  }, [spot, spots, goTo]);

  // Leaving the page takes its sound along: nothing on another page could stop
  // a clip whose record isn't there. The bar has it, unless it is one half of a pair.
  useEffect(() => () => void (spots[spotRef.current]?.release.id.startsWith("sample:") && stop()), [spots, stop]);

  // The feed is a scroller, so a swipe is the phone's own. The space behind it
  // goes wherever it goes.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      const pos = el.scrollTop / Math.max(1, el.clientHeight);
      space.pos(reduced ? Math.round(pos) : pos);
      const i = Math.round(pos);
      if (i !== activeRef.current) setActive(i);
    };
    const onScroll = () => {
      raf ||= requestAnimationFrame(read);
      if (aim.current === null) return;
      clearTimeout(rest.current);
      rest.current = window.setTimeout(() => settle.current(), REST_MS);
    };
    const taken = () => (aim.current = null);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", taken, { passive: true });
    el.addEventListener("touchstart", taken, { passive: true });
    // A turned phone or a resized window keeps its place.
    let tall = el.clientHeight;
    const ro = new ResizeObserver(() => {
      if (el.clientHeight === tall) return;
      tall = el.clientHeight;
      el.scrollTo({ top: (aim.current ?? activeRef.current) * tall, behavior: "instant" });
    });
    ro.observe(el);
    read();
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", taken);
      el.removeEventListener("touchstart", taken);
      ro.disconnect();
    };
  }, [reduced, space]);

  // Which of a pair is up.
  const half = spot >= 0 ? spot - first[spots[spot].clip] : 0;
  useEffect(() => space.half(active, spots[spot]?.clip === active ? half : 0), [space, active, half, spot, spots]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [role=dialog], [contenteditable]")) return;
      if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === "j") step(1);
      else if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "k") step(-1);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step]);

  const clip = clips[active];
  return (
    <>
      <canvas ref={canvas} className="clips-space" data-side={chat || share || undefined} data-on={space.state === "live" || undefined} aria-hidden />
      <div
        ref={scroller}
        className="clips-feed"
        data-side={chat || share || undefined}
        tabIndex={-1}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          space.lean((e.clientX / window.innerWidth) * 2 - 1, 1 - (e.clientY / window.innerHeight) * 2);
        }}
        onPointerLeave={() => space.lean(0, 0)}
      >
        {clips.map((c, i) => (
          <section
            key={c.key}
            className="clip"
            aria-label={c.kind === "guess" ? "Name this record" : `${c.release.title} by ${c.release.artist}`}
            aria-hidden={i !== active || undefined}
            inert={i !== active}
          >
            {Math.abs(i - active) <= 1 && (
              <ClipView
                clip={c}
                active={i === active}
                armed={armed}
                half={spots[spot]?.clip === i ? spot - first[i] : 0}
                mine={spots[spot]?.clip === i}
                flat={space.state === "flat"}
                onStart={(h = 0) => {
                  setArmed(true);
                  playSpot(first[i] + h);
                }}
                onDone={() => goTo(i + 1)}
                onChat={() => setChat(true)}
                onShare={() => setShare(true)}
                onTell={() => space.tell(i)}
                onScrub={space.scrub}
              />
            )}
          </section>
        ))}
      </div>
      {service === "youtube_music" && <VideoPlace className="clips-video" />}
      <div className="clips-steps">
        <button type="button" className="deck-key press-key" aria-label="Previous clip" disabled={active === 0} onClick={() => step(-1)}>
          <ChevronUp size={24} strokeWidth={1.8} aria-hidden />
        </button>
        <button type="button" className="deck-key press-key" aria-label="Next clip" disabled={active === clips.length - 1} onClick={() => step(1)}>
          <ChevronDown size={24} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      {chat && <ClipChat open onClose={() => setChat(false)} clip={clip} pool={pool} flips={flips} />}
      {share && <ClipShare open onClose={() => setShare(false)} clip={clip} watch={space.state === "live" ? space.watch : null} />}
    </>
  );
}
