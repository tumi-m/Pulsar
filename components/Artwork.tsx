"use client";

import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import Image from "next/image";
import { artCache } from "@/lib/artCache";

interface ArtworkProps {
  src: string | null | undefined;
  artist: string;
  title: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
  /** Search for a cover when there isn't one. Off for things that aren't records, like a playlist. */
  lookup?: boolean;
  /** Fired when no artwork could be resolved (stored URL + proxy both failed). */
  onUnavailable?: () => void;
}

/**
 * A load event is not proof of an image — and the absence of one is not proof
 * of success.
 *
 * Two separate failures conspired here, and between them they put the browser's
 * broken-image glyph plus oversized alt text on a fifth of the tiles in the
 * main grid, where the designed letter placeholder should have been:
 *
 * 1. `/api/artwork` answers a failed lookup with a 502 and a JSON body. Some
 *    browsers report that as a *successful* load with `naturalWidth === 0`
 *    rather than firing `error`, so `decoded()` below checks what actually
 *    arrived rather than trusting the event.
 *
 * 2. Many feed records store the proxy URL as their own `artwork_url`, so the
 *    <img> is server-rendered and the browser starts fetching it while parsing
 *    the HTML. Its `error` had already been and gone by the time React hydrated
 *    and attached a handler — 55 such tags on the home page, 0 fallbacks
 *    reached. Nothing an event handler can do fixes that, so when the element
 *    is attached we ask it directly whether it has already settled.
 */
function decoded(el: HTMLImageElement): boolean {
  return el.naturalWidth > 0 && el.naturalHeight > 0;
}

/** artCache has no change events: it is read when a source first renders. */
const noSubscribe = () => () => {};
/** The server (and hydration) has decoded nothing, so the HTML always matches. */
const serverCached = () => false;

/** Whether the source being drawn has decoded, and whether it may fade in. */
interface Shown {
  src: string;
  loaded: boolean;
  /** Decoded before it was ever drawn: show it at once, with no fade. */
  instant: boolean;
}

/**
 * Album artwork with a resilient fallback chain:
 *   1. The stored artwork_url (remote CDN via next/image, or our own
 *      /api/artwork iTunes proxy via a plain <img>)
 *   2. /api/artwork — official cover via the iTunes Search API
 *   3. A styled letter tile (never a broken-image icon)
 *
 * A cover fades up over its placeholder as it decodes (DUR.base). One that is
 * already decoded — complete when React attaches to it, or a source this
 * visit has decoded before (lib/artCache) — is drawn at once: no placeholder,
 * no fade, nothing to watch arrive a second time.
 */
export function Artwork({
  src: given,
  artist,
  title,
  sizes = "(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw",
  priority = false,
  className = "object-cover",
  lookup = true,
  onUnavailable,
}: ArtworkProps) {
  const proxied = `/api/artwork?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`;
  // A saved record can predate its artwork (crates outlive catalogue shapes):
  // look the cover up. Reading a missing url used to take the page down.
  const src = given || proxied;
  // 0 = original url, 1 = iTunes proxy, 2 = letter tile
  const [stage, setStage] = useState(0);
  // A new record (a surface that swaps its content in place, like the album
  // sheet) starts the chain again rather than inheriting the last one's stage.
  const [chainFor, setChainFor] = useState(src);
  if (chainFor !== src) {
    setChainFor(src);
    setStage(0);
  }

  const isProxySrc = src.startsWith("/api/");
  const exhausted = stage >= 2 || (stage === 1 && isProxySrc) || (!lookup && (stage > 0 || !given));
  /** The source actually being drawn — its key in artCache. */
  const shownSrc = isProxySrc || stage === 0 ? src : proxied;

  // Decided once per source, on its first render: has this visit decoded it?
  // Read through useSyncExternalStore so hydration sees the server's answer
  // (nothing decoded) and the HTML always matches.
  const cachedNow = useSyncExternalStore(noSubscribe, () => artCache.has(shownSrc), serverCached);
  const [shown, setShown] = useState<Shown>(() => ({ src: shownSrc, loaded: cachedNow, instant: cachedNow }));
  if (shown.src !== shownSrc) setShown({ src: shownSrc, loaded: cachedNow, instant: cachedNow });
  const current: Shown = shown.src === shownSrc ? shown : { src: shownSrc, loaded: cachedNow, instant: cachedNow };

  /** Give up on the current source and move to the next one in the chain. */
  const fail = useCallback(() => {
    setStage((s) => (s === 0 && !isProxySrc ? 1 : 2));
  }, [isProxySrc]);

  /** Decide from the element itself, not from which event we happened to get. */
  const settle = useCallback(
    (el: HTMLImageElement, instant: boolean) => {
      if (!decoded(el)) {
        fail();
        return;
      }
      artCache.add(shownSrc);
      // A later load event for an image that was already drawn at once must
      // not turn its fade back on.
      setShown((s) => (s.src === shownSrc && s.loaded ? s : { src: shownSrc, loaded: true, instant }));
    },
    [fail, shownSrc]
  );

  // The pre-hydration case: a server-rendered <img> that already finished will
  // never call onLoad or onError, so read its state as soon as React attaches
  // to it. Settling here, in the commit, means a cover that is already there
  // is visible in the first frame React paints — no fade from nothing. Keyed
  // on the source (through `settle`), so a swapped src is checked again.
  const imgRef = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete) settle(el, true);
    },
    [settle]
  );

  useEffect(() => {
    if (exhausted) onUnavailable?.();
  }, [exhausted, onUnavailable]);

  if (exhausted) return <ArtworkFallback artist={artist} title={title} />;

  const look = `${current.instant ? "" : "transition-opacity duration-base ease-out"} ${
    current.loaded ? "opacity-100" : "opacity-0"
  } ${className}`;

  if (stage === 1 || isProxySrc) {
    return (
      <>
        {!current.instant && <ArtworkPlaceholder show={!current.loaded} />}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={shownSrc}
          alt={`${artist} — ${title}`}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          className={`absolute inset-0 h-full w-full ${look}`}
          onLoad={(e) => settle(e.currentTarget, false)}
          onError={fail}
        />
      </>
    );
  }

  return (
    <>
      {!current.instant && <ArtworkPlaceholder show={!current.loaded} />}
      <Image
        ref={imgRef}
        src={src}
        alt={`${artist} — ${title}`}
        fill
        sizes={sizes}
        priority={priority}
        className={look}
        onLoad={(e) => settle(e.currentTarget, false)}
        onError={fail}
      />
    </>
  );
}

/**
 * A stable Walkman accent per artist, so a run of records without covers reads
 * as a shelf of different tapes rather than one tape repeated. Same artist, same
 * stripe, every session. Drawn from the palette rather than an arbitrary hue, so
 * a J-card never clashes with the deck around it.
 */
const JCARD_ACCENTS = ["#f2662c", "#4e86c7", "#ffce0a", "#7ed9ae", "#e23b2e"] as const;

export function jcardAccent(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return JCARD_ACCENTS[h % JCARD_ACCENTS.length];
}

/**
 * The end of the fallback chain, drawn as a cassette.
 *
 * Not an error state as far as the visitor is concerned — the record is real,
 * playable and crate-able; it just has no cover we could resolve, like a
 * home-dubbed tape. Layout lives in the .jcard rules in app/globals.css, which
 * size everything from the container: the same element is a 36px thumbnail, a
 * 176px tile and a 460px sideways tile.
 */
function ArtworkFallback({ artist, title }: { artist: string; title: string }) {
  return (
    <div
      role="img"
      aria-label={`${artist} — ${title}`}
      className="jcard"
      style={{ ["--jcard-accent" as string]: jcardAccent(artist.toLowerCase()) }}
    >
      <div className="jcard-shell" aria-hidden>
        <div className="jcard-label">
          <span className="jcard-initial">{artist.charAt(0).toUpperCase()}</span>
          <span className="jcard-title">{title}</span>
          <span className="jcard-artist">{artist}</span>
        </div>
        <div className="jcard-window" />
      </div>
    </div>
  );
}

/**
 * Placeholder shown until the cover decodes: a blank J-card in the deck's own
 * colours, with the spine's fold line. Static on purpose. It used to carry a
 * sweeping sheen so a grid mid-load "looked alive" — sixty animations running
 * at once on a phone, behind images most of which were about to cover them
 * (docs/redesign.md §4.2: nothing moves that the user didn't move). No
 * will-change either: it never animates, so it needs no layer of its own.
 * It fades out under the cover at DUR.base.
 */
function ArtworkPlaceholder({ show }: { show: boolean }) {
  return (
    <span
      aria-hidden
      data-art-placeholder=""
      className={`pointer-events-none absolute inset-0 transition-opacity duration-base ease-out ${
        show ? "opacity-100" : "opacity-0"
      }`}
      style={{
        background:
          "linear-gradient(90deg, transparent 0 14%, rgba(255,255,255,0.045) 14% calc(14% + 1px), transparent calc(14% + 1px)), " +
          "linear-gradient(135deg, #12121c 0%, #191926 50%, #12121c 100%)",
      }}
    />
  );
}
