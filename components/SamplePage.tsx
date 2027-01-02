"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  X,
  Play,
  Disc3,
  ChevronDown,
  ChevronLeft,
  Youtube,
  Clock,
  GitFork,
  Share2,
  Sparkles,
  Check,
  Crosshair,
  Pencil,
  Pause,
  Loader2,
} from "lucide-react";
import Link from "next/link";
import { Artwork } from "./Artwork";
import { SourceRow } from "./SourceRow";
import { useCablePath, usePairFlip } from "./samples/usePairFlip";
import { DUR, EASE, SPRING, useReducedMotion } from "@/lib/motion";
import { useScrollLock } from "@/lib/useScrollLock";
import { useDialog } from "@/lib/useDialog";
import { useBackClose } from "@/lib/useBackClose";
import { useYouTubePlayer } from "@/lib/useYouTubePlayer";
import {
  connectionKey,
  formatTimecode,
  parseTimecode,
  youtubeSearchUrl,
  type SampleTiming,
} from "@/lib/samples-media";
import { sameArtist, sameSong } from "@/lib/samples-match";
import { namedRecord } from "@/lib/clips/feed";
import { sampleSaid, type RelationRole, type SampleRef } from "@/lib/sample-ref";
import { Portal } from "./Portal";
import { usePlayer, useTransport } from "./player/PlayerProvider";
import { MiniPlayer } from "./player/MiniPlayer";
import { SampleGraph } from "./SampleGraph";
import { relatedSongs } from "@/lib/samples-graph";
import { parseCredits, type Credit } from "@/lib/credits";
import { emit, request } from "@/lib/events";
import { WAIT, within } from "@/lib/net";
import { releaseHref } from "@/lib/release-id";
import type { Release } from "@/lib/types";

export type { RelationRole, SampleRef };

export interface SampleSubject {
  artist: string;
  title: string;
  artwork_url: string;
}

/**
 * Timecodes the listener marked by ear, for the connections nobody has
 * published one for (lib/sample100 has the ones somebody has). Kept on this
 * device, per connection, the same from either end: `inSong` is always the
 * record that takes, `inSource` the one it takes from.
 */
const MARK_KEY = "pulsar_sample_marks_v2";
/** The first version kept them by title alone, and by which record was on screen. */
const MARK_KEY_V1 = "pulsar_sample_marks_v1";

export type SampleMark = Partial<Pick<SampleTiming, "inSong" | "inSource">>;

export function readMarks(): Record<string, SampleMark> {
  try {
    return JSON.parse(localStorage.getItem(MARK_KEY) || "{}");
  } catch {
    return {};
  }
}

/** A mark made before v2, the right way round for this connection. */
function legacyMark(subjectTitle: string, otherTitle: string, subjectTakes: boolean): SampleMark | null {
  try {
    const all = JSON.parse(localStorage.getItem(MARK_KEY_V1) || "{}");
    const m = all[`${subjectTitle}::${otherTitle}`.toLowerCase()] as SampleMark | undefined;
    if (!m) return null;
    return subjectTakes ? m : { inSong: m.inSource, inSource: m.inSong };
  } catch {
    return null;
  }
}

function writeMark(key: string, mark: SampleMark) {
  try {
    localStorage.setItem(MARK_KEY, JSON.stringify({ ...readMarks(), [key]: mark }));
  } catch {
    /* storage unavailable — the mark just won't persist */
  }
}

/**
 * A preview-playable stand-in for a record that isn't in the feed. The player
 * resolves audio by artist + title, so this is all it needs; the id is stable
 * so the same record shows as playing wherever it appears.
 */
function previewRelease(artist: string, title: string, artwork: string, year: string | null): Release {
  const slug = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
  return {
    id: `sample:${slug(artist)}:${slug(title)}`,
    artist,
    title,
    type: "single",
    artwork_url: artwork,
    release_date: year && /^\d{4}$/.test(year) ? `${year}-01-01` : "1900-01-01",
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
    boomplay: null,
    created_at: new Date(0).toISOString(),
    curator_note: null,
  };
}

/** One record in the pair: cover, title, artist · year, its timing mark, and a play key.
 *  Exported for test/gsap-pairrow.test.ts, which scrambles its mark like the flip timeline does. */
export function PairRow({
  slot,
  release,
  year,
  isSubject,
  player,
  mark,
  markBy,
  onMarkJump,
}: {
  /** Which end of the cable this row is — the flip (takes) or the source (is taken from). */
  slot: "flip" | "source";
  release: Release;
  year: string | null;
  isSubject: boolean;
  player: ReturnType<typeof usePlayer>;
  mark: number | null;
  /** Who says so, for the tooltip. */
  markBy?: string;
  onMarkJump?: () => void;
}) {
  const isThis = player.current?.id === release.id;
  const playingThis = isThis && player.playing;
  const loadingThis = isThis && player.loading;
  const markText = mark != null ? formatTimecode(mark) : null;
  return (
    <div className="flex items-center gap-3 px-3 py-2.5" data-flip-row={slot}>
      <div
        className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[3px] ring-1 ring-white/10"
        data-flip-cover=""
        data-playing={playingThis ? "true" : undefined}
      >
        <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="48px" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[16px] font-medium leading-snug text-ink">{release.title}</p>
        <p className="truncate text-[14px] text-ink/75">
          {release.artist}
          {year ? <span className="text-ink/70"> · {year}</span> : null}
          {isSubject ? <span className="text-ink/70"> · this track</span> : null}
        </p>
        {markText != null && (
          <button
            onClick={onMarkJump}
            className="time-chip press-key mt-1.5"
            // Named outright, not by its text: for about a second after the
            // pair is seen, the flip timeline scrambles the digits below, and
            // a screen reader would announce whatever garbage was showing.
            aria-label={`Hear ${release.title} from ${markText}`}
            title={markBy}
          >
            {/* Keyed by its text: the flip timeline's ScrambleText writes this
                span's innerHTML, orphaning React's text node. A new mark must
                mount a fresh span rather than update a node no longer shown. */}
            <Play size={11} fill="currentColor" strokeWidth={0} aria-hidden />
            <span key={markText} data-flip-time="">{markText}</span>
          </button>
        )}
      </div>
      <button
        onClick={() => (isThis ? player.toggle() : player.play(release))}
        aria-label={`${playingThis ? "Pause" : "Play preview of"} ${release.title}`}
        className={`flex h-10 w-11 flex-shrink-0 items-center justify-center press-key ${
          playingThis ? "rounded-full bg-peach text-deck" : "deck-key"
        }`}
      >
        {loadingThis ? (
          <Loader2 size={16} className="animate-spin" />
        ) : playingThis ? (
          <Pause size={16} fill="currentColor" />
        ) : (
          <Play size={16} className="ml-0.5" fill="currentColor" />
        )}
      </button>
    </div>
  );
}

/** Seconds of the source before the flip comes in: about four bars. */
const FLIP_AFTER_S = 9;

/**
 * The two moments back to back: the source where it was taken from, then the
 * song where it lands. That comparison is what a sample page is for.
 */
function HearFlip({ source, from, start, flip }: { source: Release; from: number; start: () => boolean; flip: () => void }) {
  const [on, setOn] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOn(start())} className="deck-key press-key ml-auto h-9 flex-shrink-0 px-3 text-[14px] font-medium">
        Hear the flip
      </button>
      {on && (
        <FlipWatch
          source={source}
          at={from + FLIP_AFTER_S}
          onReached={() => {
            setOn(false);
            flip();
          }}
          onLeft={() => setOn(false)}
        />
      )}
    </>
  );
}
/** Mounted only while the source plays, so nothing else follows the clock. */
function FlipWatch({ source, at, onReached, onLeft }: { source: Release; at: number; onReached: () => void; onLeft: () => void }) {
  const { elapsed } = useTransport();
  const { current, playing } = usePlayer();
  const left = current !== null && current.id !== source.id;
  const reached = !left && playing && elapsed >= at && elapsed < at + 5;
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !(left || reached)) return;
    done.current = true;
    (reached ? onReached : onLeft)();
  }, [left, reached, onReached, onLeft]);
  return null;
}

/** Where the times come from, and any later moments that are cut differently. */
function TimingLine({ timing }: { timing: SampleTiming }) {
  const more = timing.moments.slice(1);
  return (
    <p className="mt-2.5 text-[14px] leading-relaxed text-ink/75">
      {more.length > 0 && (
        <>
          Again at {more.map(([a, b]) => `${formatTimecode(a)}, from ${formatTimecode(b)}`).join("; ")}.{" "}
        </>
      )}
      Times marked by ear, to {timing.toleranceSec < 1 ? "a quarter of a second" : "the second"}, in{" "}
      <a href={timing.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline decoration-white/30 underline-offset-2 hover:decoration-current">
        Sample100-ext
      </a>
      .
    </p>
  );
}

/** What to call the connected record, given which way the relationship runs. */
function otherLabel(role: RelationRole): string {
  switch (role) {
    case "samples":
      return "The source";
    case "sampledBy":
      return "The flip";
    case "covers":
      return "The original";
    case "coveredBy":
      return "The cover";
    default:
      return "The remix";
  }
}

/**
 * One sample relationship, as an A/B comparison.
 *
 * The thing WhoSampled is actually loved for is hearing both records back to
 * back at the exact moment the sample lands. That's what this card is: a single
 * player with a two-way switch, plus one-tap timestamp capture off the live
 * playhead. Everything else — three columns of thumbnails fighting for room on
 * a 390px phone — was noise.
 */
function SampleCard({
  sample,
  index,
  baseArtist,
  subject,
  subjectVideoId,
  releases,
}: {
  sample: SampleRef;
  index: number;
  baseArtist: string;
  subject: SampleSubject;
  subjectVideoId: string | null;
  releases?: Release[];
}) {
  const [videoId, setVideoId] = useState<string | null>(null);
  const [, setState] = useState<"idle" | "loading" | "none">("idle");
  const [playing, setPlaying] = useState(false);
  const [side, setSide] = useState<"other" | "subject">("other");
  const [manual, setManual] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  // The record's own cover: Cover Art Archive when the MusicBrainz recording
  // id resolves to one, iTunes proxy otherwise (built into <Artwork>).
  const [cover, setCover] = useState<string | null>(null);

  // Resolving a YouTube id means scraping a search page. Doing that for every
  // card the moment the panel opens fired a dozen slow requests at once and
  // made the whole thing feel broken; now a card only asks once it's near the
  // viewport.
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = cardRef.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: "300px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [near]);

  useEffect(() => {
    let cancelled = false;
    if (!sample.mbid) return;
    fetch(`/api/sample-cover?mbid=${sample.mbid}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.url) setCover(d.url);
      })
      .catch(() => {
        /* no CAA cover — iTunes fallback takes over */
      });
    return () => {
      cancelled = true;
    };
  }, [sample.mbid]);

  const otherArtist = sample.artist ?? baseArtist;
  // Which record is the newer one that takes, and which is the source.
  const subjectTakes = sample.role === "samples" || sample.role === "covers" || sample.role === "remixOf";

  // Where it lands and where it was taken from: the listener's own mark first
  // (they put it there), then the published one.
  const key = subjectTakes
    ? connectionKey(subject.artist, subject.title, otherArtist, sample.title)
    : connectionKey(otherArtist, sample.title, subject.artist, subject.title);
  const [mark, setMark] = useState<SampleMark>({});
  useEffect(() => {
    setMark(readMarks()[key] ?? legacyMark(subject.title, sample.title, subjectTakes) ?? {});
  }, [key, subject.title, sample.title, subjectTakes]);

  const saveMark = useCallback(
    (patch: SampleMark) => {
      setMark((m) => {
        const next = { ...m, ...patch };
        writeMark(key, next);
        return next;
      });
    },
    [key]
  );
  const inSong = mark.inSong ?? sample.timing?.inSong ?? null;
  const inSource = mark.inSource ?? sample.timing?.inSource ?? null;
  const timeOf = (which: "subject" | "other") =>
    (which === "subject") === subjectTakes ? inSong : inSource;
  const markField = (which: "subject" | "other"): keyof SampleMark =>
    (which === "subject") === subjectTakes ? "inSong" : "inSource";
  const markBy = (which: "subject" | "other") =>
    mark[markField(which)] != null
      ? "You marked this moment"
      : sample.timing
        ? `Marked in ${sample.timing.source}`
        : undefined;

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    setState("loading");
    (async () => {
      try {
        const res = await fetch(
          `/api/ytvideo?artist=${encodeURIComponent(sample.artist ?? baseArtist)}&title=${encodeURIComponent(sample.title)}`,
          { signal: within(WAIT.quick) }
        );
        const data = await res.json();
        if (cancelled) return;
        setVideoId(data.videoId ?? null);
        setState(data.videoId ? "idle" : "none");
      } catch {
        if (!cancelled) setState("none");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sample.artist, sample.title, baseArtist, near]);

  const isCovers = sample.role === "covers" || sample.role === "coveredBy";
  const isRemix = sample.role === "remixOf" || sample.role === "remixedBy";
  // ── the A/B player ────────────────────────────────────────────
  const onOther = side === "other";
  const activeVideoId = onOther ? videoId : subjectVideoId;
  const activeStart = timeOf(side) ?? 0;
  const yt = useYouTubePlayer(activeVideoId, playing, activeStart);

  /** Capture the live playhead for whichever side is showing. */
  const markNow = () => {
    const t = yt.currentTime();
    if (t == null) {
      setManual(true);
      return;
    }
    saveMark({ [markField(side)]: t });
    setFlash(formatTimecode(t));
    window.setTimeout(() => setFlash(null), 1800);
  };

  /** Jump the player to a mark — switching sides first if need be. */
  const jumpTo = (target: "other" | "subject", seconds: number) => {
    if (side !== target) setSide(target);
    setPlaying(true);
    // A side switch reloads the video; seek once it's had a moment to swap.
    window.setTimeout(() => yt.seek(seconds), side === target ? 0 : 700);
  };

  const player = usePlayer();
  const [showVideo, setShowVideo] = useState(false);
  // One song at a time: whichever was asked for last.
  const quiet = useRef(() => {});
  useEffect(() => {
    quiet.current = () => {
      if (player.playing || player.loading) player.toggle();
    };
  });
  useEffect(() => {
    if (playing) quiet.current();
  }, [playing]);
  const [sounding, setSounding] = useState(player.playing);
  if (sounding !== player.playing) {
    setSounding(player.playing);
    if (player.playing) setPlaying(false);
  }

  /**
   * Hear a record from a moment in it: in Pulsar's own player when a service is
   * connected, in the video when there is one, and otherwise by offering to
   * connect a service. A 30-second preview can't: nobody says where in the song
   * it was cut from. True when Pulsar's player took it.
   */
  const hearAt = (target: "other" | "subject", release: Release, seconds: number): boolean => {
    if (player.playAt(release, seconds)) return true;
    if (target === "other" ? videoId : subjectVideoId) {
      setShowVideo(true);
      jumpTo(target, seconds);
    } else request("pulsar-open-services", { play: release, at: seconds });
    return false;
  };
  const hasVideo = Boolean(videoId || subjectVideoId);

  const otherCover =
    cover ?? `/api/artwork?artist=${encodeURIComponent(otherArtist)}&title=${encodeURIComponent(sample.title)}`;
  const subjectSide = {
    release: previewRelease(subject.artist, subject.title, subject.artwork_url, null),
    year: null as string | null,
    isSubject: true,
  };
  const otherSide = {
    release: previewRelease(otherArtist, sample.title, otherCover, sample.year),
    year: sample.year,
    isSubject: false,
  };
  const top = subjectTakes ? subjectSide : otherSide;
  const bottom = subjectTakes ? otherSide : subjectSide;
  const topSide: "subject" | "other" = subjectTakes ? "subject" : "other";
  const bottomSide: "subject" | "other" = subjectTakes ? "other" : "subject";
  const topMark = timeOf(topSide);
  const bottomMark = timeOf(bottomSide);

  const isSampleRole = sample.role === "samples" || sample.role === "sampledBy";
  const connector = isSampleRole
    ? sample.partial ? "replays" : "samples"
    : isCovers ? "covers" : "remixes";
  const connectorTone = isSampleRole ? "text-peach" : isCovers ? "text-aqua" : "text-butter";

  // The pair's cable, and the "how it was flipped" timeline that replays it.
  // The key is what the row SAYS — which records, which timings — not its
  // cover URL, which resolves a beat later and would restart the timeline.
  const pairRef = useRef<HTMLDivElement | null>(null);
  const cable = useCablePath(pairRef);
  usePairFlip(
    pairRef,
    `${sample.role}|${sample.artist ?? ""}|${sample.title}|${topMark ?? ""}|${bottomMark ?? ""}`
  );
  // The card itself fades in place, rather than rising, when motion is unwelcome.
  const reduced = useReducedMotion();
  // The API fills `description` with boilerplate ("Samples “X” by Y") when it
  // has nothing specific; that just repeats the rows above. Keep real notes.
  const note = /^(Samples|Sampled in|Covers|Covered by|Remix of|Remixed in) \u201C/.test(sample.description)
    ? null
    : sample.description;

  // If the sampled/original track is itself in the loaded catalog, cross-link
  // to its release page — samples as a doorway into discovery, not a dead end.
  const catalogHit = releases?.find(
    (r) => sameArtist(r.artist, otherArtist) && sameSong(r.title, sample.title)
  );

  return (
    <motion.div
      ref={cardRef}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduced
          ? { duration: DUR.instant }
          : { delay: 0.05 + Math.min(index, 6) * 0.05, duration: 0.4, ease: EASE.out }
      }
    >
      <div className="relative">
        {/* ── The pair, WhoSampled-style ──────────────────────────────
            The song that does the sampling on top, the record it takes from
            below, joined by what kind of connection it is — each with its own
            play key. This card used to be a single YouTube player that needed
            a resolved video id; when none resolved (no API key, spent quota,
            no upload) the whole card became a "Find it on YouTube" box and you
            couldn't hear either record in the app. The keys play Pulsar's
            30-second previews through the main player, which need no key. */}
        <div
          ref={pairRef}
          className="relative overflow-hidden rounded-[20px] bg-white/[0.06] ring-1 ring-inset ring-white/[0.09]"
        >
          <PairRow
            {...top}
            slot="flip"
            player={player}
            mark={topMark}
            markBy={markBy(topSide)}
            onMarkJump={topMark != null ? () => hearAt(topSide, top.release, topMark) : undefined}
          />
          <div className="flex items-center gap-3 border-y border-white/[0.08] px-3 py-1.5">
            {/* The cover column, kept clear for the cable drawn over it; the
                label then lines up with the titles above and below. */}
            <span aria-hidden="true" className="h-5 w-12 flex-shrink-0" />
            <span className={`text-balance text-[14px] font-medium ${connectorTone}`}>
              {connector}
            </span>
            {topMark != null && bottomMark != null && (
              <HearFlip
                source={bottom.release}
                from={bottomMark}
                flip={() => hearAt(topSide, top.release, topMark)}
                start={() => hearAt(bottomSide, bottom.release, bottomMark)}
              />
            )}
          </div>
          <PairRow
            {...bottom}
            slot="source"
            player={player}
            mark={bottomMark}
            markBy={markBy(bottomSide)}
            onMarkJump={bottomMark != null ? () => hearAt(bottomSide, bottom.release, bottomMark) : undefined}
          />
          {/* The cable from the source's cover up into the flip's — the way
              the sound went. Plain SVG, drawn in full: this is the finished
              state with or without GSAP, and the timeline never touches it.
              The trail (a brighter copy the signal lights as it climbs) and
              the dot (the signal itself) are the timeline's additions, so
              both stay invisible at rest. Never takes a tap. */}
          {cable && (
            <svg
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 h-full w-full overflow-visible ${connectorTone}`}
              fill="none"
            >
              <path
                data-flip-cable=""
                d={cable}
                stroke="currentColor"
                strokeOpacity={0.6}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
              <path
                data-flip-trail=""
                d={cable}
                opacity={0}
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              />
              <g data-flip-dot="" opacity={0}>
                <circle r={6} fill="currentColor" fillOpacity={0.22} />
                <circle r={2.5} fill="currentColor" />
              </g>
            </svg>
          )}
        </div>

        {sample.timing && <TimingLine timing={sample.timing} />}

        {/* What's actually taken, when the catalogue says — the "element" line. */}
        {note && <p className="mt-2.5 text-[15px] leading-relaxed text-ink/80">{note}</p>}

        {/* ── Full tracks, on YouTube ──────────────────────────────────
            Optional, and the only place timing marks are captured: a moment
            inside a 30-second preview isn't a moment in the song. */}
        {hasVideo ? (
          <div className="mt-3">
            <button
              onClick={() => {
                setShowVideo((v) => !v);
                // Put away, it has stopped: left "on", it came back as an empty black box.
                setPlaying(false);
              }}
              aria-expanded={showVideo}
              className="deck-key press-key flex min-h-11 w-full items-center justify-between px-3.5 text-[14px] font-medium"
            >
              <span className="flex items-center gap-1.5">
                <Youtube size={17} className="text-[#ff5a4c]" aria-hidden /> Watch the full tracks
              </span>
              <ChevronDown size={17} aria-hidden className={`transition-transform duration-fast ${showVideo ? "rotate-180" : ""}`} />
            </button>
            {showVideo && (
              <>
                <div className="mt-2 flex rounded-[18px] border border-white/10 bg-black/30 p-1">
                  {(
                    [
                      { id: "other" as const, label: otherLabel(sample.role), enabled: Boolean(videoId) },
                      { id: "subject" as const, label: "This track", enabled: Boolean(subjectVideoId) },
                    ]
                  ).filter((x) => x.enabled).map((x) => (
                    <button
                      key={x.id}
                      onClick={() => {
                        setSide(x.id);
                        setPlaying(true);
                      }}
                      aria-pressed={side === x.id}
                      className={`flex-1 truncate rounded-xl px-3 py-1.5 text-[13px] font-semibold transition-colors ${
                        side === x.id ? "bg-deck-600 text-ink shadow-key" : "text-ink-400 hover:text-ink"
                      }`}
                    >
                      {x.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 aspect-video w-full overflow-hidden rounded-[20px] border border-white/10 bg-black/40">
                  {!playing ? (
                    <button
                      onClick={() => activeVideoId && setPlaying(true)}
                      disabled={!activeVideoId}
                      className="group relative h-full w-full disabled:cursor-default"
                      aria-label={`Play ${onOther ? sample.title : subject.title} on YouTube`}
                    >
                      {activeVideoId ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`https://i.ytimg.com/vi/${activeVideoId}/hqdefault.jpg`} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-ink/55">
                          <Disc3 size={30} />
                        </span>
                      )}
                      {activeVideoId && (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 ring-1 ring-white/40">
                            <Play size={18} className="ml-0.5 text-white" fill="currentColor" />
                          </span>
                        </span>
                      )}
                    </button>
                  ) : yt.status === "unavailable" ? (
                    <iframe
                      key={`${activeVideoId}-${activeStart}`}
                      className="h-full w-full"
                      src={`https://www.youtube.com/embed/${activeVideoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1${
                        activeStart ? `&start=${Math.floor(activeStart)}` : ""
                      }`}
                      title={onOther ? sample.title : subject.title}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                    />
                  ) : (
                    <div ref={yt.hostRef} className="h-full w-full" />
                  )}
                </div>
              </>
            )}
          </div>
        ) : null}

        {/* timestamps + actions */}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {showVideo && (
          <button
            onClick={markNow}
            disabled={!playing}
            className={`deck-key press-key flex min-h-11 items-center gap-2 px-3.5 text-[14px] font-medium disabled:opacity-40 ${flash ? "!text-aqua" : ""}`}
            title={
              playing
                ? "Mark the moment you’re hearing right now"
                : "Play the track first, then mark the moment"
            }
          >
            <Crosshair size={16} aria-hidden />
            {flash ? `Marked ${flash}` : "Mark this moment"}
          </button>
          )}

          <button
            onClick={() => setManual((v) => !v)}
            aria-expanded={manual}
            className="deck-key press-key flex min-h-11 items-center gap-2 px-3.5 text-[14px] font-medium"
            title="Type where the sample lands in each track"
          >
            <Pencil size={15} aria-hidden /> {inSong != null || inSource != null ? "Correct the times" : "Add the times"}
          </button>

          {/* Always a way out to YouTube: the exact video when one is pinned,
              a search for the record when not. The old branch rendered nothing
              at all in the second case and left the card with no action. */}
          <a
            href={
              videoId
                ? `https://www.youtube.com/watch?v=${videoId}${
                    timeOf("other") != null ? `&t=${Math.floor(timeOf("other")!)}` : ""
                  }`
                : youtubeSearchUrl(sample.artist ?? baseArtist, sample.title)
            }
            target="_blank"
            rel="noopener noreferrer"
            className="deck-key press-key flex min-h-11 items-center gap-2 px-3.5 text-[14px] font-medium"
          >
            <Youtube size={17} className="text-[#ff5a4c]" aria-hidden /> {videoId ? "Open on YouTube" : "Find on YouTube"}
          </a>
          {catalogHit && (
            <Link
              href={releaseHref(catalogHit)}
              className="deck-key press-key flex min-h-11 items-center gap-2 px-3.5 text-[14px] font-medium"
            >
              <Disc3 size={16} aria-hidden /> Open its page
            </Link>
          )}
        </div>

        {/* manual entry — the fallback when there's no playhead to read */}
        {manual && (
          <div className="mt-3 border-t border-white/10 pt-3">
            <p className="flex items-start gap-2 text-[14px] leading-relaxed text-ink/80">
              <Clock size={15} className="mt-1 flex-shrink-0" />
              Play it, then type the minute and second. Your marks are kept on this device
              {sample.timing ? " and shown in place of the published ones" : ""}.
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[14px] font-medium text-ink">
                  Lands in {top.release.title} at
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  defaultValue={inSong != null ? formatTimecode(inSong) : ""}
                  placeholder="0:42"
                  onBlur={(e) => {
                    const s = parseTimecode(e.target.value);
                    if (s != null && formatTimecode(s) !== formatTimecode(inSong ?? -1)) saveMark({ inSong: s });
                  }}
                  className="well h-12 w-full rounded-2xl px-3 font-mono text-[16px] placeholder:text-ink/60 focus:outline-none focus:ring-2 focus:ring-peach"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[14px] font-medium text-ink">
                  Taken from {bottom.release.title} at
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  defaultValue={inSource != null ? formatTimecode(inSource) : ""}
                  placeholder="1:15"
                  onBlur={(e) => {
                    const s = parseTimecode(e.target.value);
                    if (s != null && formatTimecode(s) !== formatTimecode(inSource ?? -1)) saveMark({ inSource: s });
                  }}
                  className="well h-12 w-full rounded-2xl px-3 font-mono text-[16px] placeholder:text-ink/60 focus:outline-none focus:ring-2 focus:ring-peach"
                />
              </label>
            </div>
            <button
              onClick={() => setManual(false)}
              className="deck-key press-key mt-3 h-11 w-full text-[14px] font-medium"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </motion.div>
  );
}

const names = (list: Credit[]) => list.map((c) => c.name).join(", ");

/**
 * WhoSampled-style breakdown: the song at the top, then each documented
 * connection as an A/B card you can flip between and timestamp.
 */
export function SamplePage({
  subject,
  samples,
  onClose,
  releases,
  onLookup,
  addressed = false,
}: {
  subject: SampleSubject | null;
  samples: SampleRef[];
  onClose: () => void;
  releases?: Release[];
  /** When provided, related tracks navigate to that song's breakdown. */
  onLookup?: (artist: string, title: string) => void;
  /** On /samples: the page's address says which song this is. */
  addressed?: boolean;
}) {
  const [graphOpen, setGraphOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // Resolved once here rather than per card — every card's "This track" side
  // plays the same video, and the lookup is a scrape.
  const [subjectVideoId, setSubjectVideoId] = useState<string | null>(null);
  useScrollLock(Boolean(subject));
  // This overlay opens OVER the release panel, in its own portal. Without these
  // it wasn't part of the overlay stack: Escape and Back skipped it and closed
  // the release panel underneath, focus stayed behind it, and the release
  // panel's Tab trap kept keyboard users out of it entirely.
  const link = subject ? `/samples?artist=${encodeURIComponent(subject.artist)}&title=${encodeURIComponent(subject.title)}` : "";
  useBackClose(Boolean(subject), onClose, addressed ? link : undefined);
  const dialogRef = useDialog<HTMLDivElement>(Boolean(subject), { modal: true });
  const reduced = useReducedMotion();

  const subjArtist = subject?.artist;
  const subjTitle = subject?.title;
  useEffect(() => {
    if (!subjArtist || !subjTitle) return;
    let cancelled = false;
    fetch(
      `/api/ytvideo?artist=${encodeURIComponent(subjArtist)}&title=${encodeURIComponent(subjTitle)}`
    )
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setSubjectVideoId(d?.videoId ?? null);
      })
      .catch(() => {
        /* the A/B switch just stays one-sided */
      });
    return () => {
      cancelled = true;
    };
  }, [subjArtist, subjTitle]);

  // Tell the quest engine this song's breakdown is on screen: once when it
  // opens and once per song navigated to, keyed on the song itself so a
  // re-render (the video lookup landing, a card flipping) isn't another view.
  useEffect(() => {
    if (subjArtist && subjTitle) emit("pulsar-samples-viewed", { artist: subjArtist, title: subjTitle });
  }, [subjArtist, subjTitle]);

  if (!subject) return null;
  const contains = samples.filter((s) => s.role === "samples");
  const sampledIn = samples.filter((s) => s.role === "sampledBy");
  const covers = samples.filter((s) => s.role === "covers");
  const coveredBy = samples.filter((s) => s.role === "coveredBy");
  const remixOf = samples.filter((s) => s.role === "remixOf");
  const remixedBy = samples.filter((s) => s.role === "remixedBy");

  // Related tracks — songs that share sample DNA (WhoSampled's "related" strip).
  // Pure + cheap, so computed inline (no hook) after the null guard above.
  // Excluding the records already on this page: the sampled source came back
  // as a "related track" that "shares 1 source" — itself — so the same record
  // was listed twice, once as the sample and once as related. Related should
  // mean OTHER songs built on the same DNA.
  const onPage = new Set(
    samples.map((x) => `${(x.artist ?? subject.artist).toLowerCase()}::${x.title.toLowerCase()}`)
  );
  const related = relatedSongs(subject.artist, subject.title, 12)
    .filter((r) => !onPage.has(`${r.artist.toLowerCase()}::${r.title.toLowerCase()}`))
    .slice(0, 6);

  // Credits for the subject — prefer the release's pre-computed credits, else
  // parse the artist + title on the spot (deterministic, keyless).
  const subjectRelease = releases?.find(
    (r) =>
      r.artist.toLowerCase() === subject.artist.toLowerCase() &&
      (r.title.toLowerCase() === subject.title.toLowerCase() ||
        r.clean_title?.toLowerCase() === subject.title.toLowerCase())
  );
  const credits: Credit[] =
    subjectRelease?.credits ?? parseCredits(subject.artist, subject.title).credits;
  const featCredits = credits.filter((c) => c.role === "featured");
  const prodCredits = credits.filter((c) => c.role === "producer");
  const remixCredits = credits.filter((c) => c.role === "remixer");

  const playNode = (artist: string, title: string) => {
    // Open a YouTube tab for the node — quickest "hear the source" path.
    const q = encodeURIComponent(`${artist} ${title}`);
    window.open(`https://www.youtube.com/results?search_query=${q}`, "_blank", "noopener,noreferrer");
  };

  const section = (label: string, list: SampleRef[], keyPrefix: string, offset: number) =>
    list.length > 0 && (
      <>
        <h3 className="album-h mt-8">{label}</h3>
        <div className="grid auto-rows-max grid-cols-1 gap-7">
          {list.map((s, i) => (
            <SampleCard
              key={`${keyPrefix}-${i}`}
              sample={s}
              index={offset + i}
              baseArtist={subject.artist}
              subject={subject}
              subjectVideoId={subjectVideoId}
              releases={releases}
            />
          ))}
        </div>
      </>
    );

  return (
    <Portal>
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: 20 }}
      transition={reduced ? { duration: DUR.instant } : SPRING}
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={subject ? `Sample breakdown — ${subject.artist}, ${subject.title}` : "Sample breakdown"}
      className="panel-sky fixed inset-0 z-modal flex flex-col lg:bottom-3 lg:left-auto lg:right-3 lg:top-[72px] lg:w-[min(50vw,860px)] lg:overflow-hidden lg:rounded-[28px] lg:ring-1 lg:ring-white/10"
    >
      <div className="panel-head">
        <button type="button" onClick={onClose} aria-label="Back" className="panel-key">
          <ChevronLeft size={20} aria-hidden />
        </button>
        <h2 className="panel-title">Samples</h2>
        <button
          type="button"
          onClick={() =>
            request("pulsar-ai-ask", {
              about: { ...namedRecord(subject.artist, subject.title), artwork_url: subject.artwork_url ?? null },
              facts: samples.slice(0, 8).map(sampleSaid),
            })
          }
          aria-label={`Ask the Selector about ${subject.title}`}
          title="Ask about this song"
          className="panel-key"
        >
          <Sparkles size={18} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(window.location.origin + link).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }).catch(() => {});
          }}
          aria-label="Copy a link to this sample breakdown"
          title="Copy a link to this breakdown"
          className={`panel-key ${copied ? "!text-aqua" : ""}`}
        >
          {copied ? <Check size={18} aria-hidden /> : <Share2 size={18} aria-hidden />}
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-5 sm:px-6">
        <div className="flex items-center gap-4 sm:gap-5">
          <div className="album-sleeve relative h-24 w-24 flex-shrink-0 overflow-hidden rounded-[4px] sm:h-32 sm:w-32">
            <Artwork src={subject.artwork_url} artist={subject.artist} title={subject.title} sizes="128px" />
          </div>
          <div className="min-w-0">
            <h3 className="font-wide text-balance text-[24px] font-light leading-[1.05] tracking-[-0.035em] sm:text-[32px]">{subject.title}</h3>
            <p className="mt-1.5 truncate text-[16px] text-ink/85">{subject.artist}</p>
            {credits.some((c) => c.role !== "main") && (
              <p className="mt-0.5 text-[14px] leading-snug text-ink/75">
                {[
                  featCredits.length > 0 && `Featuring ${names(featCredits)}`,
                  prodCredits.length > 0 && `Produced by ${names(prodCredits)}`,
                  remixCredits.length > 0 && `Remixed by ${names(remixCredits)}`,
                ]
                  .filter(Boolean)
                  .join(". ")}
              </p>
            )}
          </div>
        </div>

        {section("What it samples", contains, "c", 0)}
        {section("Where it’s sampled", sampledIn, "s", contains.length)}
        {section("Covers", covers, "cv", contains.length + sampledIn.length)}
        {section("Covered by", coveredBy, "cb", contains.length + sampledIn.length + covers.length)}
        {section(
          "Remixes",
          [...remixOf, ...remixedBy],
          "rx",
          contains.length + sampledIn.length + covers.length + coveredBy.length
        )}

        {/* Other songs built from the same records */}
        {related.length > 0 && (
          <section className="mt-9">
            <h3 className="album-h">Built from the same records</h3>
            <ul className="-mx-2">
              {related.map((r) => (
                <SourceRow
                  key={`${r.artist}-${r.title}`}
                  artist={r.artist}
                  title={r.title}
                  count={r.sharedSources.length || undefined}
                  unit="in common"
                  plural="in common"
                  onOpen={() => (onLookup ? onLookup(r.artist, r.title) : playNode(r.artist, r.title))}
                />
              ))}
            </ul>
          </section>
        )}

        {/* The lineage graph is a lens on the same connections, so it waits for
            a tap at the end rather than pushing them below the fold. */}
        <section className="mt-8">
          <button
            type="button"
            onClick={() => setGraphOpen((v) => !v)}
            aria-expanded={graphOpen}
            className="deck-key press-key flex min-h-12 w-full items-center gap-2.5 px-4 text-[15px] font-medium"
          >
            <GitFork size={17} aria-hidden />
            <span className="flex-1 text-left">{graphOpen ? "Hide the family tree" : "Draw the family tree"}</span>
            <ChevronDown size={18} aria-hidden className={`transition-transform duration-fast ${graphOpen ? "rotate-180" : ""}`} />
          </button>
          {graphOpen && (
            <div className="mt-3">
              <SampleGraph artist={subject.artist} title={subject.title} onPlayNode={playNode} />
            </div>
          )}
        </section>

        <p className="mt-8 text-[14px] leading-relaxed text-ink/70">
          Connections come from a hand-checked catalogue and MusicBrainz; the plays are 30-second previews. To save where
          a sample lands, watch the full tracks and press Mark this moment.
        </p>
      </div>
      {/* On phones this overlay covers the main transport, so a preview started
          from a card would play with nothing on screen to pause it. The panel
          carries its own, as the Selector does. */}
      <div className="flex-shrink-0 border-t border-white/10 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] empty:hidden">
        <MiniPlayer />
      </div>
    </motion.div>
    </Portal>
  );
}
