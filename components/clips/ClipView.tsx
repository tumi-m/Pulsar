"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, Heart, MessageCircle, Play, Share } from "lucide-react";
import { Artwork } from "@/components/Artwork";
import { CrateIcon } from "@/components/CrateIcon";
import { usePlayerActions, usePlayerState, useTransport } from "@/components/player/PlayerProvider";
import type { Clip } from "@/lib/clips/feed";
import { useSong, type Heard } from "@/lib/heard";
import { lower } from "@/lib/lower";
import { lineAt, linesOf, openingOf } from "@/lib/clips/lines";
import { cratesWith, getCrates, removeFromPlaylist, toggleFavorite, togglePlaylist } from "@/lib/collection";
import { request } from "@/lib/events";
import { formatTimecode } from "@/lib/samples-media";
import { playSfx } from "@/lib/sfx";
import { releaseHref } from "@/lib/release-id";
import type { Release } from "@/lib/types";
import { useCollectionState } from "@/lib/useCollectionState";
import { answered, useStreak } from "./streak";
import { FLIP_AFTER_S } from "./ClipsFeed";

/** How long a clip lasts when there is nothing to hear: long enough to read it. */
const SILENT_S = 16;
/** Two taps this close together are one double tap. */
const DOUBLE_MS = 230;

interface Props {
  clip: Clip;
  active: boolean;
  /** Somebody has pressed something, so sound is allowed. */
  armed: boolean;
  /** Which of a pair is on. */
  half: number;
  /** The player is on this clip. */
  mine: boolean;
  /** The 3D isn't coming: draw the record here instead. */
  flat: boolean;
  onStart(half?: number): void;
  onDone(): void;
  onChat(): void;
  onShare(): void;
  onTell(): void;
  onScrub(dx: number): void;
}

/** In the crate they are filling, or out of whichever it is in: with a way back, since that may be one they made long ago. */
function keep(r: Release) {
  const from = cratesWith(r.id);
  if (!from.length) return void togglePlaylist(r);
  const name = from.length > 1 ? `${from.length} crates` : getCrates().find((c) => c.id === from[0])?.name;
  request("pulsar-toast", { text: `${r.title} is out of ${name}.`, undo: removeFromPlaylist(r.id) });
}

const yearOf = (r: Release) => (r.release_date.startsWith("1900") ? null : r.release_date.slice(0, 4));

/** What a clip says as it plays: about the record, and then about the song of it that is on. */
function wordsFor(clip: Clip, half: number, song: Heard | null): string[] {
  if (clip.kind !== "flip") return [...linesOf(clip.release.curator_note), ...(song?.hear ? linesOf(`${song.title}: ${lower(song.hear)}`, 3) : [])];
  if (half === 0) {
    const y = yearOf(clip.source);
    const at = clip.at?.[1];
    return [y ? `First, the record from ${y}.` : "First, the record it came from.", at ? `The part they took is ${formatTimecode(at)} in.` : "Listen for the part they took.", "Now hear what became of it."];
  }
  const at = clip.at?.[0];
  const y = yearOf(clip.release);
  return [y ? `And this is what it became in ${y}.` : "And this is what it became.", ...(at ? [`It comes in at ${formatTimecode(at)}.`] : []), ...linesOf(clip.note, 5)];
}

export function ClipView(props: Props) {
  const { clip, active, mine, half } = props;
  const shown = clip.kind === "flip" && half === 0 ? clip.source : clip.release;
  const { fav, inList } = useCollectionState(clip.release.id);
  const [answer, setAnswer] = useState<string | null>(null);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number; tilt: number }[]>([]);
  const secret = clip.kind === "guess" && !answer;
  const known = useSong(clip.release.id);
  const { service } = usePlayerState();
  const song = mine && !service && clip.release.type !== "single" ? known : null;
  const [reading, setReading] = useState(false);

  const love = (at?: { x: number; y: number }) => {
    if (at) {
      const id = performance.now();
      setHearts((h) => [...h.slice(-5), { id, ...at, tilt: ((id * 7) % 34) - 17 }]);
      setTimeout(() => setHearts((h) => h.filter((k) => k.id !== id)), 1100);
      if (fav) return;
    }
    toggleFavorite(clip.release);
    playSfx("key");
  };

  return (
    <div className="clip-in" data-secret={secret || undefined} data-kind={clip.kind} data-reading={reading || undefined}>
      {props.flat && <FlatRecord clip={clip} half={half} told={!secret} />}
      <Touch {...props} label={secret ? "this record" : `${shown.title} by ${shown.artist}`} onLove={love} />
      <div className="clip-col">
        <div className="clip-foot">
          {secret ? (
            <Guess clip={clip} onAnswer={(id) => { setAnswer(id); props.onTell(); }} />
          ) : (
            <>
              {clip.kind === "guess" && <Verdict right={answer === clip.release.id} />}
              {clip.kind === "flip" ? (
                <div className="clip-pair" role="group" aria-label="Which one to hear">
                  {[clip.source, clip.release].map((r, i) => (
                    <button key={r.id} type="button" className="press-key" aria-pressed={half === i} onClick={() => props.onStart(i)}>
                      <span className="clip-pair-art">
                        <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="48px" />
                      </span>
                      <span className="min-w-0">
                        <b>{r.title}</b>
                        <small>{[r.artist, yearOf(r)].filter(Boolean).join(", ")}</small>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="clip-name">
                  <h2>
                    <Link href={releaseHref(clip.release)}>
                      {clip.release.title}
                      {"\u2060\u00a0"}
                      <ArrowUpRight size={22} strokeWidth={1.5} className="inline-block align-[-0.1em]" aria-hidden />
                    </Link>
                  </h2>
                  <p>
                    {[clip.release.artist, yearOf(clip.release)].filter(Boolean).join(", ")}
                    {song && <span className="clip-song">, playing {song.title}</span>}
                  </p>
                </div>
              )}
              <Captions
                lines={wordsFor(clip, half, song)}
                {...props}
                full={clip.kind === "flip" ? clip.note : clip.release.curator_note}
                reading={reading}
                onReading={setReading}
              />
            </>
          )}
          <Scrub mine={mine} active={active} onDone={props.onDone} />
        </div>
        <div className="clip-rail">
          <button type="button" className="press-key" aria-pressed={fav} aria-label="Favorite" onClick={() => love()}>
            <span data-pop={fav || undefined}>
              <Heart size={27} strokeWidth={1.7} aria-hidden className={fav ? "fill-rose text-rose" : ""} />
            </span>
            <small aria-hidden>Favorite</small>
          </button>
          <button
            type="button"
            className="press-key"
            aria-pressed={inList}
            aria-label="In my crate"
            onClick={() => {
              keep(clip.release);
              playSfx("drop");
            }}
          >
            <span data-pop={inList || undefined}>
              <CrateIcon size={27} filled={inList} className={inList ? "text-peach" : ""} />
            </span>
            <small aria-hidden>{inList ? "In crate" : "Crate"}</small>
          </button>
          {!secret && (
            <button type="button" className="press-key" aria-label="Ask about this record" onClick={props.onChat}>
              <span>
                <MessageCircle size={27} strokeWidth={1.7} aria-hidden />
              </span>
              <small aria-hidden>Ask</small>
            </button>
          )}
          <button type="button" className="press-key" aria-label="Share this clip" onClick={props.onShare}>
            <span>
              <Share size={26} strokeWidth={1.7} aria-hidden />
            </span>
            <small aria-hidden>Share</small>
          </button>
        </div>
      </div>
      {hearts.map((h) => (
        <span key={h.id} className="clip-heart" style={{ left: h.x, top: h.y, "--tilt": `${h.tilt}deg` } as CSSProperties} aria-hidden>
          <Heart size={108} strokeWidth={0} className="fill-rose" />
        </span>
      ))}
    </div>
  );
}

/**
 * The clip itself is the control: tap to play or pause, tap twice to love it,
 * pull sideways to move through the song with the record turning under your
 * thumb. Up and down stay the feed's.
 */
function Touch({ armed, active, mine, onStart, onScrub, onLove, label }: Props & { label: string; onLove(at: { x: number; y: number }): void }) {
  const { playing, loading } = usePlayerState();
  const { toggle, seek } = usePlayerActions();
  const { progress, duration } = useTransport();
  const on = mine && playing;
  const tap = useRef<{ t: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const grip = useRef<{ x: number; y: number; from: number; at: number; pulling: boolean; w: number } | null>(null);
  const [pull, setPull] = useState<number | null>(null);
  const pulled = useRef(false);
  useEffect(() => () => clearTimeout(tap.current?.t), []);

  const press = () => (mine ? toggle() : onStart());
  // A tap waits to see whether it is the first of two. A clip that started by
  // itself meanwhile is doing what was asked, and isn't to be stopped for it.
  const late = useRef({ on, mine, press });
  useEffect(() => {
    late.current = { on, mine, press };
  });
  const point = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const end = (e: RPointerEvent<HTMLButtonElement>, ok: boolean) => {
    const g = grip.current;
    grip.current = null;
    if (!g?.pulling) return;
    if (ok) seek(g.at);
    setPull(null);
    e.preventDefault();
  };
  return (
    <>
      <button
        type="button"
        className="clip-touch"
        aria-label={`${on ? "Pause" : "Play"} ${label}`}
        onPointerDown={(e) => {
          pulled.current = false;
          if (e.button === 0) grip.current = { x: e.clientX, y: e.clientY, from: progress, at: progress, pulling: false, w: e.currentTarget.clientWidth };
        }}
        onPointerMove={(e) => {
          const g = grip.current;
          if (!g || !mine || !duration) return;
          const dx = e.clientX - g.x;
          if (!g.pulling) {
            if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(e.clientY - g.y) * 1.4) return;
            g.pulling = pulled.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          onScrub(e.movementX / g.w);
          g.at = Math.min(0.995, Math.max(0, g.from + dx / g.w));
          setPull(g.at);
        }}
        onPointerUp={(e) => end(e, true)}
        onPointerCancel={(e) => end(e, false)}
        onClick={(e) => {
          if (pulled.current) return;
          // From a keyboard, there's no second tap to wait for.
          if (e.detail === 0) return press();
          const p = point(e);
          const last = tap.current;
          if (last && Math.hypot(last.x - p.x, last.y - p.y) < 60) {
            clearTimeout(last.t);
            tap.current = null;
            return onLove(p);
          }
          // The first press is what lets a browser make any sound at all: it can't wait.
          if (!armed) return onStart();
          tap.current = { ...p, t: setTimeout(() => { tap.current = null; if (late.current.on === on && late.current.mine === mine) late.current.press(); }, DOUBLE_MS) };
        }}
      />
      {pull !== null && (
        <span className="clip-pull" aria-hidden>
          {formatTimecode(pull * duration)}
          <small>{formatTimecode(duration)}</small>
        </span>
      )}
      {active && !on && !(mine && loading) && pull === null && (
        <span className="clip-play" aria-hidden>
          <Play size={28} strokeWidth={0} className="ml-1 fill-current" />
        </span>
      )}
    </>
  );
}

/**
 * The story: its opening while nothing plays, then a line at a time, each word
 * arriving as if it had just been said. All of it is behind "more".
 */
function Captions({
  lines,
  mine,
  active,
  armed,
  half,
  clip,
  onStart,
  full,
  reading,
  onReading,
}: Props & { lines: string[]; full?: string | null; reading: boolean; onReading(on: boolean): void }) {
  const { progress, elapsed } = useTransport();
  const { hasAudio, loading, service } = usePlayerState();
  // A service plays it from the moment that was taken, minutes in; a preview starts at nought.
  // While it is being looked for there is only where it will start, and that is not time it has had.
  const turn = hasAudio ? elapsed - (service && clip.kind === "flip" ? clip.at?.[1] ?? 0 : 0) : 0;
  const silent = useSilence(active && mine && !hasAudio && !loading);
  const flip = clip.kind === "flip";
  const at = !mine ? 0 : silent !== null ? silent : flip && half === 0 ? Math.max(0, Math.min(1, turn / FLIP_AFTER_S)) : progress;
  const { index } = lineAt(lines, at);

  // The record has had its turn: bring the song in.
  const over = flip && half === 0 && mine && active && (silent !== null ? silent > 0.5 : turn >= FLIP_AFTER_S);
  const start = useRef(onStart);
  useEffect(() => {
    start.current = onStart;
  });
  useEffect(() => {
    if (over) start.current(1);
  }, [over]);

  // Nothing plays until the first tap: until then its opening sentence stands whole.
  const opening = !armed && !mine && full ? openingOf(full) : "";
  const line = opening || lines[index];
  const id = useId();
  return (
    <div className="clip-caption">
      {full && !reading && <p className="sr-only">{full}</p>}
      {reading ? (
        <p id={id} className="clip-story" tabIndex={0}>
          {full}
        </p>
      ) : (
        line && (
          <p key={`${half}:${opening ? "all" : index}`} className="clip-line" data-long={line.length > 54 || undefined} aria-hidden={full ? true : undefined}>
            {line.split(" ").map((w, i) => (
              <span key={i} style={{ "--i": opening ? i / 3 : i } as CSSProperties}>
                {w}{" "}
              </span>
            ))}
          </p>
        )
      )}
      {full && full.length > 60 && (
        <button type="button" className="clip-more" aria-expanded={reading} aria-controls={reading ? id : undefined} onClick={() => onReading(!reading)}>
          {reading ? "Less" : "More"}
        </button>
      )}
      {silent !== null && <small className="clip-mute">No preview of this one, so just its story</small>}
    </div>
  );
}

/** Seconds of a clip with nothing to hear, 0 to 1; null while there is something. */
function useSilence(on: boolean): number | null {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!on) return;
    const from = Date.now();
    const id = setInterval(() => setT((Date.now() - from) / 1000), 250);
    return () => {
      clearInterval(id);
      setT(0);
    };
  }, [on]);
  return on ? Math.min(1, t / SILENT_S) : null;
}

/** Where you are in it. A silent clip moves on by itself when its story is told. */
function Scrub({ mine, active, onDone }: { mine: boolean; active: boolean; onDone(): void }) {
  const { progress, elapsed, duration } = useTransport();
  const { hasAudio, loading } = usePlayerState();
  const { seek } = usePlayerActions();
  const silent = useSilence(active && mine && !hasAudio && !loading);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    if (silent === 1) done.current();
  }, [silent]);
  const at = mine ? (silent ?? progress) : 0;
  const usable = mine && silent === null && duration > 0;
  return (
    <div className="clip-bar" style={{ "--at": at } as CSSProperties}>
      <input
        type="range"
        min={0}
        max={1000}
        value={Math.round(at * 1000)}
        disabled={!usable}
        aria-label="Where you are in the clip"
        aria-valuetext={usable ? `${formatTimecode(elapsed)} of ${formatTimecode(duration)}` : undefined}
        onChange={(e) => seek(Number(e.target.value) / 1000)}
      />
    </div>
  );
}

function Guess({ clip, onAnswer }: { clip: Clip & { kind: "guess" }; onAnswer(id: string): void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { run } = useStreak();
  const pick = (id: string) => {
    if (picked) return;
    setPicked(id);
    const right = id === clip.release.id;
    answered(right);
    playSfx(right ? "success" : "error");
    // Long enough to see which it was, then the sleeve turns over.
    setTimeout(() => onAnswer(id), 620);
  };
  return (
    <div className="clip-guess">
      <h2>What’s playing?</h2>
      <p>{run > 1 ? `${run} right in a row` : "Name it by ear"}</p>
      <div role="group" aria-label="Your answer">
        {clip.options.map((r) => (
          <button
            key={r.id}
            type="button"
            className="press-key"
            aria-disabled={picked ? true : undefined}
            data-is={picked ? (r.id === clip.release.id ? "right" : r.id === picked ? "wrong" : "other") : undefined}
            onClick={() => pick(r.id)}
          >
            <b>{r.title}</b>
            <small>{r.artist}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Verdict({ right }: { right: boolean }) {
  const { run, best } = useStreak();
  return (
    <p className="clip-verdict" role="status" data-right={right || undefined}>
      {right ? (run > 1 ? `Right. ${run} in a row${run === best && run > 2 ? ", your best yet" : ""}.` : "Right.") : "Not that one. It was this:"}
    </p>
  );
}

/** The record without any 3D: its sleeve, and the disc half out of it. */
function FlatRecord({ clip, half, told }: { clip: Clip; half: number; told: boolean }) {
  const { playing } = usePlayerState();
  const r = useMemo(() => (clip.kind === "flip" && half === 0 ? clip.source : clip.release), [clip, half]);
  return (
    <div className="clip-flat" aria-hidden>
      <div className="float-sleeve" data-out={(playing && told) || undefined}>
        <span className="float-disc">
          <span className="float-label">{told && <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="160px" />}</span>
        </span>
        <span className="float-cover">
          {told ? <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="320px" /> : <span className="clip-plain">?</span>}
        </span>
      </div>
    </div>
  );
}
