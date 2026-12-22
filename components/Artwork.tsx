"use client";

import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from "react";
import Image from "next/image";
import { artCache } from "@/lib/artCache";
import { Sleeve } from "./Sleeve";

interface ArtworkProps {
  src: string | null | undefined;
  artist: string;
  title: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
  /** Search for a cover when there isn't one. Off for things that aren't records, like a playlist. */
  lookup?: boolean;
  /** Decides which inks suit the sleeve printed when there is no cover. */
  genre?: string | null;
  /** Fired when no artwork could be resolved (stored URL + proxy both failed). */
  onUnavailable?: () => void;
}

/**
 * A load event is not proof of an image — and the absence of one is not proof
 * of success.
 *
 * Two separate failures conspired here, and between them they put the browser's
 * broken-image glyph plus oversized alt text on a fifth of the tiles in the
 * main grid, where the designed letter placeholder should have been (it is a printed sleeve now):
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
const serverDrawing = () => true;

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
 *      /api/artwork lookup via a plain <img>)
 *   2. /api/artwork — the cover, looked up by name in three catalogues
 *   3. A sleeve printed for the record (components/Sleeve)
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
  genre,
  onUnavailable,
}: ArtworkProps) {
  const proxied = `/api/artwork?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`;
  // A saved record can predate its artwork (crates outlive catalogue shapes):
  // look the cover up. Reading a missing url used to take the page down.
  const src = given || proxied;
  // 0 = original url, 1 = looked up by name, 2 = printed sleeve. Whatever
  // failed a moment ago somewhere else on the page is passed over.
  const first = () => (!artCache.wasMissed(src) ? 0 : src !== proxied && !src.startsWith("/api/") && !artCache.wasMissed(proxied) ? 1 : 2);
  const hydrating = useSyncExternalStore(noSubscribe, serverCached, serverDrawing);
  const [stage, setStage] = useState(() => (hydrating ? 0 : first()));
  // A new record (a surface that swaps its content in place, like the album
  // sheet) starts the chain again rather than inheriting the last one's stage.
  const [chainFor, setChainFor] = useState(src);
  if (chainFor !== src) {
    setChainFor(src);
    setStage(first());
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
    artCache.miss(shownSrc);
    setStage((s) => (s === 0 && !isProxySrc && !artCache.wasMissed(proxied) ? 1 : 2));
  }, [isProxySrc, shownSrc, proxied]);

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

  if (exhausted) return <Sleeve artist={artist} title={title} genre={genre} />;

  const look = `${current.instant ? "" : "transition-opacity duration-base ease-out"} ${
    current.loaded ? "opacity-100" : "opacity-0"
  } ${className}`;

  if (stage === 1 || isProxySrc) {
    return (
      <>
        {!current.instant && <ArtworkPlaceholder show={!current.loaded} artist={artist} title={title} genre={genre} />}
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
      {!current.instant && <ArtworkPlaceholder show={!current.loaded} artist={artist} title={title} genre={genre} />}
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

/** How long a cover may take before its sleeve is put out in its place. */
const PATIENCE_MS = 500;

/** One observer for every cover still on its way: `seen` runs once, when it comes into view. */
let watcher: IntersectionObserver | null = null;
const waiting = new WeakMap<Element, () => void>();
function whenSeen(el: Element, seen: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  watcher ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      waiting.get(e.target)?.();
      waiting.delete(e.target);
      watcher?.unobserve(e.target);
    }
  });
  waiting.set(el, seen);
  watcher.observe(el);
  return () => {
    waiting.delete(el);
    watcher?.unobserve(el);
  };
}

/**
 * What is there until the cover decodes: an empty slot, then, if the cover is
 * slow, the record's own printed sleeve. On a good connection nobody sees
 * either; on a bad one the page is a shelf of sleeves, not a wall of blanks.
 * Nothing in it moves, and it fades out under the cover.
 */
function ArtworkPlaceholder({ show, artist, title, genre }: { show: boolean; artist: string; title: string; genre?: string | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!show || late || !ref.current) return;
    let timer = 0;
    const stop = whenSeen(ref.current, () => {
      timer = window.setTimeout(() => setLate(true), PATIENCE_MS);
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, [show, late]);
  return (
    <span
      ref={ref}
      aria-hidden
      data-art-placeholder=""
      className={`pointer-events-none absolute inset-0 bg-deck-700 transition-opacity duration-base ease-out ${show ? "opacity-100" : "opacity-0"}`}
    >
      {late && (
        <span className="sleeve-late absolute inset-0">
          <Sleeve artist={artist} title={title} genre={genre} />
        </span>
      )}
    </span>
  );
}
