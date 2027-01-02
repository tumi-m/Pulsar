"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, ExternalLink, TriangleAlert, X } from "lucide-react";
import { Artwork } from "../Artwork";
import { PLATFORMS } from "../platforms";
import {
  disconnectProvider,
  ensureDspConfig,
  exportCrate,
  handleDspRedirect,
  type BuildResult,
} from "@/lib/dsp";
import { readPending, saveTrip, takeTrip } from "@/lib/dsp/shared";
import { isLost, isOffline } from "@/lib/net";
import { emit, onRequest, request, type ExportJob, type PulsarEventMap } from "@/lib/events";
import { DUR, EASE, useReducedMotion } from "@/lib/motion";
import { playSfx } from "@/lib/sfx";
import { saveSongs } from "@/lib/exportFiles";
import type { Release } from "@/lib/types";

/** Thrown from the progress callback to stop a build the listener cancelled. */
class Cancelled extends Error {}

type Build = { job: ExportJob; done: number; current: Release | null };
type Failure = { job: ExportJob; message: string };

const platformOf = (key: string) => PLATFORMS.find((p) => p.key === key);

/** Failures a fresh sign-in can fix. */
const NEEDS_SIGN_IN = /403|refused|expired|sign-in|session|approved/i;

/** Where each service's own fixes live, for whoever runs this Pulsar. */
const DEV_CONSOLE: Record<string, { url: string; label: string } | undefined> = {
  spotify: { url: "https://developer.spotify.com/dashboard", label: "Spotify dashboard" },
  youtube_music: { url: "https://console.cloud.google.com/apis/credentials", label: "Google Cloud credentials" },
  tidal: { url: "https://developer.tidal.com/dashboard", label: "TIDAL developer portal" },
  apple_music: { url: "https://developer.apple.com/account/resources/authkeys/list", label: "Apple Developer keys" },
};

/** How long the connection has to have been gone, or back, before it is worth a word. */
const OFFLINE_AFTER_MS = 1_800;

/**
 * Every playlist export, on every page.
 *
 * It lived inside the home page's crate, behind a full-screen cover that kept
 * you from the app for as long as a big crate took to match. An export is a
 * request now (`request("pulsar-export", job)`), and this card in the corner
 * runs it: progress, then the playlist, or what went wrong and what to do.
 * It also takes the trip back from a service's sign-in, and says the short
 * things ("Tracklist copied") other panels ask it to.
 */
export function ExportCenter() {
  const reduced = useReducedMotion();
  const router = useRouter();
  const [build, setBuild] = useState<Build | null>(null);
  const [made, setMade] = useState<BuildResult | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; back?: string; n: number } | null>(null);
  /** The build that owns the card; anything older has been cancelled. */
  const running = useRef(0);
  const busy = useRef(false);

  const say = useCallback(
    (m: PulsarEventMap["pulsar-toast"]) => setToast((t) => ({ ...(typeof m === "string" ? { text: m } : m), n: (t?.n ?? 0) + 1 })),
    []
  );
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 7000 : Math.max(2600, toast.text.length * 55));
    return () => clearTimeout(t);
  }, [toast]);

  const run = useCallback(
    async (job: ExportJob) => {
      // One at a time: a second would race the first for the same playlist, or
      // fire a second consent redirect that kills the first.
      if (busy.current) {
        say("One export at a time. This one is still going.");
        return;
      }
      busy.current = true;
      const id = ++running.current;
      const live = () => running.current === id;
      setMade(null);
      setFailure(null);
      setBuild({ job, done: 0, current: job.releases[0] ?? null });
      // In case this one goes by way of a consent screen, which always comes
      // back to the front page.
      saveTrip({ from: window.location.pathname });
      try {
        const result = await exportCrate(
          job.provider,
          job.name,
          job.releases,
          (done) => {
            // Cancel takes effect at the next record. Only YouTube has made
            // anything by then: it adds each song as it finds it.
            if (!live()) throw new Cancelled();
            setBuild({ job, done, current: job.releases[done] ?? null });
          },
          job.options
        );
        if (!live()) return;
        setBuild(null);
        if (result === "redirecting") return; // on the way to the consent screen
        setMade(result);
        playSfx("success");
        emit("pulsar-export-done", { provider: result.provider, count: result.addedReleases });
      } catch (err) {
        if (!live() || err instanceof Cancelled) return;
        setBuild(null);
        playSfx("error");
        const message = isLost(err) ? "The connection dropped before this was done. Try it again when it’s steadier." : err instanceof Error ? err.message : "Something went wrong.";
        setFailure({ job, message });
      } finally {
        if (live()) busy.current = false;
      }
    },
    [say]
  );

  useEffect(() => {
    const offJob = onRequest("pulsar-export", (job) => void run(job));
    const offToast = onRequest("pulsar-toast", say);
    return () => {
      offJob();
      offToast();
    };
  }, [run, say]);

  // The connection went, and came back. Said once it has been gone a moment: a
  // train passes in and out of signal, and each blip is not news.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    let told = false;
    const change = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const off = isOffline();
        if (off === told) return;
        told = off;
        say(off ? "You’re offline. Your crates and anything already loaded still work." : "Back online.");
      }, OFFLINE_AFTER_MS);
    };
    if (isOffline()) change();
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, [say]);

  // Back from a service's consent screen: finish the sign-in, then carry on
  // with the crate that was waiting.
  useEffect(() => {
    let live = true;
    (async () => {
      const returning = /[?&](code|error)=/.test(window.location.search);
      const waiting = readPending();
      if (!returning && !waiting) return;
      // Something on screen NOW: the config fetch and the token exchange take
      // a second or two, and a second tap in that window started a parallel
      // export.
      if (returning && waiting?.releases.length) {
        setBuild({ job: waiting, done: 0, current: null });
      }
      await ensureDspConfig().catch(() => {});
      const outcome = await handleDspRedirect();
      if (!live) return;
      const trip = takeTrip();
      if (returning && trip.from && trip.from !== window.location.pathname) router.replace(trip.from, { scroll: false });
      if (!outcome || "connected" in outcome || "failed" in outcome) setBuild(null);
      if (!outcome) return;
      if ("connected" in outcome) {
        const name = platformOf(outcome.connected)?.label ?? "the service";
        if (trip.listen) request("pulsar-service-connected", outcome.connected);
        else say(`Connected to ${name}. Export your crate again to make the playlist.`);
      } else if ("failed" in outcome) {
        const label = platformOf(outcome.failed)?.label ?? "The service";
        const message = outcome.message ?? `${label} sign-in didn't complete.`;
        if (!outcome.releases.length) say(message);
        else
          setFailure({
            job: { provider: outcome.failed, name: outcome.name, releases: outcome.releases, options: outcome.options },
            message,
          });
      } else void run(outcome);
    })();
    return () => {
      live = false;
    };
  }, [run, say, router]);

  const cancel = () => {
    const adding = build?.job.provider === "youtube_music" && build.done > 0;
    running.current++;
    busy.current = false;
    setBuild(null);
    say(adding ? "Export cancelled. Songs already added stay in the playlist." : "Export cancelled. Nothing was created.");
  };

  const card = build ? "build" : failure ? "failure" : made ? "made" : null;
  const plat = platformOf(build?.job.provider ?? failure?.job.provider ?? made?.provider ?? "");
  const label = plat?.label ?? "the service";

  return (
    <>
      <div className="on-bar pointer-events-none fixed inset-x-3 bottom-[calc(var(--player-h,0px)+var(--well-h,0px)+16px)] z-toast flex justify-center sm:inset-x-auto sm:right-4 sm:justify-end">
        {/* One card, and only what is in it changes: made to wait for the last
            state to leave, a quick export was over before it, and never said so. */}
        <AnimatePresence initial={false}>
          {card && (
            <motion.section
              key="card"
              aria-label={card === "build" ? `Exporting to ${label}` : card === "made" ? "Playlist ready" : "Export failed"}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
              transition={{ duration: reduced ? DUR.instant : DUR.base, ease: EASE.out }}
              className="export-card pointer-events-auto w-full sm:w-[400px]"
            >
              <motion.div key={card} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? DUR.instant : DUR.fast }}>
              {build && (
                <>
                  <div className="flex items-center gap-3.5">
                    <span className="relative h-14 w-14 flex-shrink-0 overflow-hidden rounded-[3px] bg-black/40">
                      <AnimatePresence initial={false}>
                        {build.current && (
                          <motion.span
                            key={build.current.id}
                            className="absolute inset-0"
                            initial={reduced ? { opacity: 0 } : { y: "100%" }}
                            animate={{ y: 0, opacity: 1 }}
                            exit={reduced ? { opacity: 0 } : { y: "-100%" }}
                            transition={{ duration: DUR.base, ease: EASE.out }}
                          >
                            <Artwork
                              src={build.current.artwork_url}
                              artist={build.current.artist}
                              title={build.current.title} genre={build.current.genre}
                              sizes="56px"
                            />
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[16px] font-medium leading-snug">{build.job.name}</p>
                      <p className="truncate text-[14px] text-ink/75" aria-live="polite">
                        {build.done >= build.job.releases.length
                          ? `Saving to ${label}`
                          : build.current
                            ? `Finding ${build.current.title}`
                            : `Signing in to ${label}`}
                      </p>
                    </div>
                    <span className="lcd px-2.5 py-1 text-[15px] tabular-nums" aria-hidden>
                      {String(build.done).padStart(2, "0")}/{String(build.job.releases.length).padStart(2, "0")}
                    </span>
                  </div>
                  <div className="mt-3.5 flex items-center gap-3">
                    <span
                      role="progressbar"
                      aria-label="Records matched"
                      aria-valuemin={0}
                      aria-valuemax={build.job.releases.length}
                      aria-valuenow={build.done}
                      className="h-[7px] flex-1 overflow-hidden rounded-[2px] bg-black/50"
                    >
                      <span
                        className="block h-full origin-left bg-peach transition-transform duration-base ease-out"
                        style={{ transform: `scaleX(${build.done / Math.max(1, build.job.releases.length)})` }}
                      />
                    </span>
                    {build.done < build.job.releases.length && (
                      <button type="button" onClick={cancel} className="deck-key press-key h-10 px-3.5 text-[14px] font-medium">
                        Cancel
                      </button>
                    )}
                  </div>
                </>
              )}

              {made && !build && (
                <>
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-aqua text-deck">
                      <Check size={17} strokeWidth={3} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[16px] font-medium leading-snug" role="status">
                        {made.updated
                          ? made.addedTracks === 0
                            ? `${made.name} was already up to date`
                            : `${made.name} is up to date`
                          : `${made.name} is on your ${label}`}
                      </p>
                      <p className="mt-0.5 text-[14px] leading-snug text-ink/80">
                        {made.trackCount} {made.trackCount === 1 ? "song" : "songs"} from {made.addedReleases} of{" "}
                        {made.totalReleases} {made.totalReleases === 1 ? "record" : "records"}
                        {made.updated && made.addedTracks ? `, ${made.addedTracks} of them new` : ""}.
                      </p>
                    </div>
                    <CloseKey onClick={() => setMade(null)} />
                  </div>
                  {made.note && <p className="mt-3 rounded-2xl bg-butter/15 px-3 py-2 text-[14px] leading-snug text-butter">{made.note}</p>}
                  {made.unmatched && made.unmatched.length > 0 && (
                    <details className="mt-2.5">
                      <summary className="group flex min-h-10 cursor-pointer list-none items-center gap-1.5 text-[14px] font-medium text-ink/80 hover:text-ink">
                        {made.unmatched.length} not found on {label}
                        <ChevronDown size={15} aria-hidden className="transition-transform duration-fast [details[open]_&]:rotate-180" />
                      </summary>
                      <ul className="max-h-36 grid auto-rows-max grid-cols-1 gap-1 overflow-y-auto pb-1 text-[14px] leading-snug text-ink/75">
                        {made.unmatched.map((u) => (
                          <li key={u}>{u}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <a
                    href={made.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="play-key press-key mt-3.5 flex h-11 items-center justify-center gap-2"
                  >
                    <ExternalLink size={16} aria-hidden />
                    <span className="key-legend">Open in {label}</span>
                  </a>
                </>
              )}

              {failure && !build && (
                <>
                  <div className="flex items-start gap-3">
                    <TriangleAlert size={22} className="mt-0.5 flex-shrink-0 text-rose" aria-hidden />
                    <div className="min-w-0 flex-1" role="alert">
                      <p className="text-[16px] font-medium leading-snug">{failure.job.name} didn&rsquo;t export</p>
                      <p className="mt-1 text-[14px] leading-relaxed text-ink/80">{failure.message}</p>
                    </div>
                    <CloseKey onClick={() => setFailure(null)} />
                  </div>
                  <div className="mt-3.5 flex flex-wrap gap-2">
                    {/* A permission failure can't be retried with the same
                        token, so signing in again leads. */}
                    {NEEDS_SIGN_IN.test(failure.message) && (
                      <button
                        type="button"
                        onClick={async () => {
                          const { job } = failure;
                          await disconnectProvider(job.provider);
                          void run(job);
                        }}
                        className="play-key press-key h-11 flex-1 px-4"
                      >
                        <span className="key-legend whitespace-nowrap">Reconnect to {label}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void run(failure.job)}
                      className="deck-key press-key h-11 flex-1 whitespace-nowrap px-4 text-[14px] font-medium"
                    >
                      Try again
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveSongs(failure.job).then(say)}
                      className="deck-key press-key h-11 flex-1 whitespace-nowrap px-4 text-[14px] font-medium"
                    >
                      Save as CSV
                    </button>
                  </div>
                  {NEEDS_SIGN_IN.test(failure.message) && DEV_CONSOLE[failure.job.provider] && (
                    <p className="mt-3 text-[14px] text-ink/75">
                      Is this your Pulsar? Check the{" "}
                      <a
                        href={DEV_CONSOLE[failure.job.provider]!.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-ink underline decoration-white/30 underline-offset-2 hover:decoration-current"
                      >
                        {DEV_CONSOLE[failure.job.provider]!.label}
                      </a>
                      .
                    </p>
                  )}
                </>
              )}
              </motion.div>
            </motion.section>
          )}
        </AnimatePresence>
      </div>

      {/* Short messages. Centred by the wrapper, so the entrance's transform is
          free to move it. */}
      <div
        role="status"
        className="toast-stand on-bar pointer-events-none fixed inset-x-0 bottom-[calc(var(--player-h,0px)+20px)] z-toast flex justify-center px-4"
      >
        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.n}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? DUR.instant : DUR.fast, ease: EASE.out }}
              className={`absolute bottom-0 flex max-w-[min(92vw,30rem)] items-center gap-1 rounded-[22px] bg-cream text-[15px] font-medium leading-snug text-deck shadow-[0_14px_34px_rgba(0,0,0,0.5)] ${
                toast.undo ? "pointer-events-auto py-0 pl-4 pr-1.5" : "px-4 py-2.5 text-center"
              }`}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{toast.text}</span>
              {toast.undo && (
                <button
                  type="button"
                  onClick={() => {
                    toast.undo?.();
                    setToast(null);
                  }}
                  className="press-key h-11 flex-shrink-0 rounded-full px-3 font-semibold underline decoration-deck/40 underline-offset-4 hover:decoration-deck"
                >
                  {toast.back ?? "Undo"}
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

function CloseKey({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Close" className="panel-key -mr-2 -mt-2">
      <X size={18} aria-hidden />
    </button>
  );
}
