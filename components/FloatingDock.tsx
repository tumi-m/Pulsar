"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { motion, AnimatePresence } from "motion/react";
import type { Release } from "@/lib/types";
import { getFavorites, getCrates, type Crate } from "@/lib/collection";
import { PLATFORMS } from "./platforms";
import { useBackClose } from "@/lib/useBackClose";
import { useReducedMotion } from "@/lib/motion";
import { Portal } from "./Portal";
import { PlaylistBuildOverlay } from "./PlaylistBuildOverlay";
import {
  exportCrate,
  handleDspRedirect,
  ensureDspConfig,
  prepareAppleMusic,
  providerConfigured,
  disconnectProvider,
  type BuildResult,
} from "@/lib/dsp";
import { readPending } from "@/lib/dsp/shared";
import { playSfx } from "@/lib/sfx";
import { emit, onRequest } from "@/lib/events";
// The recap video sheet: its frame is light and drawn at once; Remotion's
// Player and the composition inside it are fetched the first time Video is
// pressed (or hovered), and a failed fetch is a retryable message in the
// sheet rather than an error that takes the page down.
import { CrateVideoFrame } from "./CrateVideoFrame";

// The panel and its export view are only drawn once asked for: their code
// follows the page.
const CratePanel = dynamic(() => import("./CratePanel").then((m) => m.CratePanel), { ssr: false });
const ExportSheet = dynamic(() => import("./ExportSheet").then((m) => m.ExportSheet), { ssr: false });

interface FloatingDockProps {
  onOpen: (r: Release) => void;
  /** Records an empty crate offers to start with. */
  suggestions?: readonly Release[];
}

type Panel = "favorites" | "playlist" | null;

/** Where each service's own fixes live — linked from the export error card. */
const DEV_CONSOLE: Record<string, { url: string; label: string } | undefined> = {
  spotify: { url: "https://developer.spotify.com/dashboard", label: "Open Spotify dashboard" },
  youtube_music: { url: "https://console.cloud.google.com/apis/credentials", label: "Open Google Cloud credentials" },
  tidal: { url: "https://developer.tidal.com/dashboard", label: "Open TIDAL developer portal" },
  apple_music: { url: "https://developer.apple.com/account/resources/authkeys/list", label: "Open Apple Developer keys" },
};

/** Thrown from the progress callback to stop a build the user cancelled. */
class BuildCancelled extends Error {}

/**
 * The collection's engine room: opens the crate panel (CratePanel), runs its
 * exports and shows how they went. It has no floating keys of its own any
 * more; the crate key is in the navbar, and on a phone in the search dock.
 */
export function FloatingDock({ onOpen, suggestions = [] }: FloatingDockProps) {
  const reduceMotion = useReducedMotion();
  // Each build gets an id; Cancel marks THAT build. A single boolean was reset
  // by the next build, which un-cancelled a build still running.
  const buildSeq = useRef(0);
  const cancelledBuild = useRef(0);
  const [panel, setPanel] = useState<Panel>(null);

  const [favs, setFavs] = useState<Release[]>([]);
  const [crates, setCrates] = useState<Crate[]>([]);
  const [activeCrateId, setActiveCrateId] = useState<string>("default");
  // Crate → playlist export sheet.
  const [exporting, setExporting] = useState(false);
  // Crate → recap video sheet (it owns its own Back/Escape entry). Holds the
  // crate it was opened on; see videoKey below for why.
  const [videoFor, setVideoFor] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Bumped whenever the runtime DSP config is (re)fetched, so providerConfigured
  // re-evaluates and the export sheet's "Creates playlist" badges update.
  const [cfgTick, setCfgTick] = useState(0);
  // Live playlist build: progress + success card.
  const [building, setBuilding] = useState<{
    done: number;
    total: number;
    label: string;
    color: string;
    current?: Release | null;
    recent?: Release[];
  } | null>(null);
  const [built, setBuilt] = useState<BuildResult | null>(null);
  const [buildError, setBuildError] = useState<{
    label: string;
    color: string;
    message: string;
    key: string;
    /** The crate that failed — Try again / CSV act on THIS, not the open panel. */
    releases: Release[];
    name: string;
  } | null>(null);
  // The result and error cards sit OVER the crate panel. Without
  // their own entries, Escape and Back skipped them and closed the panel
  // underneath while they stayed on screen.
  useBackClose(Boolean(built), () => setBuilt(null));
  useBackClose(Boolean(buildError), () => setBuildError(null));
  // The tape-deck chime for a playlist that landed, the buzz for one that
  // didn't — keyed on the cards themselves, so every path that shows one
  // (a direct build, a resumed sign-in, Try again) sounds the same.
  useEffect(() => {
    if (!built) return;
    playSfx("success");
    // Same key, same reason: one quest signal per playlist that landed.
    emit("pulsar-export-done", { provider: built.provider, count: built.addedReleases });
  }, [built]);
  useEffect(() => {
    if (buildError) playSfx("error");
  }, [buildError]);

  // Re-check the live DSP config each time the export sheet opens — a client
  // id set in Vercel since page load should light up "Creates playlist" right
  // away instead of after a redeploy. `key={cfgTick}` on the platform grid
  // forces the badges to re-render with the fresh values.
  useEffect(() => {
    if (!exporting) return;
    ensureDspConfig(true)
      .then(() => {
        setCfgTick((t) => t + 1);
        // Warm MusicKit now, so the Apple sign-in popup can open inside the
        // tap that asks for it (see prepareAppleMusic).
        prepareAppleMusic();
      })
      .catch(() => {});
  }, [exporting]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const refresh = () => {
    setFavs(getFavorites());
    const cs = getCrates();
    setCrates(cs);
    setActiveCrateId((id) => (cs.some((c) => c.id === id) ? id : cs[0]?.id ?? "default"));
  };

  const activeCrate = crates.find((c) => c.id === activeCrateId) ?? crates[0];

  // Returning from a DSP's OAuth consent screen — finish auth and resume the
  // playlist build that was pending before we redirected.
  useEffect(() => {
    (async () => {
      // Back from a sign-in with a crate waiting? Show the build overlay NOW,
      // before the config fetch and token exchange — that window used to show
      // nothing, and a second tap during it started a parallel export.
      if (/[?&](code|error)=/.test(window.location.search)) {
        const waiting = readPending();
        if (waiting) {
          const plat = PLATFORMS.find((p) => p.key === waiting.provider);
          setBuilding({
            done: 0,
            total: waiting.releases.length,
            label: plat?.label ?? "your service",
            color: plat?.color ?? "#1DB954",
            current: null,
            recent: [],
          });
        }
      }
      // Pull live DSP client config first so providerConfigured() (used all
      // over the export sheet) reflects the server's current env, not just the
      // build-time inlines.
      await ensureDspConfig().catch(() => {});
      setCfgTick((t) => t + 1);
      const outcome = await handleDspRedirect();
      if (!outcome || "connected" in outcome || "failed" in outcome) setBuilding(null);
      if (!outcome) return;
      if ("connected" in outcome) {
        const plat = PLATFORMS.find((p) => p.key === outcome.connected);
        flash(`Connected to ${plat?.label ?? "the service"} — export your crate again to build the playlist.`);
        return;
      }
      // Failures on the way back from a sign-in get the same card as any other
      // failure — Reconnect, Try again, CSV. They went to a 2.6-second toast,
      // and the first export always takes this path.
      if ("failed" in outcome) {
        const plat = PLATFORMS.find((p) => p.key === outcome.failed);
        setBuildError({
          label: plat?.label ?? "Export",
          color: plat?.color ?? "#1DB954",
          message:
            outcome.message ??
            `${plat?.label ?? "The"} sign-in didn't complete, so the crate wasn't exported.`,
          key: outcome.failed,
          releases: outcome.releases,
          name: outcome.name,
        });
        return;
      }
      const pending = outcome;
      const plat = PLATFORMS.find((p) => p.key === pending.provider);
      const label = plat?.label ?? "your DSP";
      const color = plat?.color ?? "#1DB954";
      const queued = pending.releases;
      const myBuild = ++buildSeq.current;
      const isCancelled = () => cancelledBuild.current === myBuild;
      setBuilding({ done: 0, total: queued.length, label, color, current: queued[0] ?? null, recent: [] });
      try {
        const result = await exportCrate(pending.provider, pending.name, queued, (done, total) => {
          if (isCancelled()) throw new BuildCancelled();
          setBuilding({
            done,
            total,
            label,
            color,
            current: queued[done] ?? queued[done - 1] ?? null,
            recent: queued.slice(Math.max(0, done - 6), done).reverse(),
          });
        });
        if (isCancelled()) return;
        setBuilding(null);
        if (result !== "redirecting") setBuilt(result);
      } catch (err) {
        if (isCancelled() || err instanceof BuildCancelled) return;
        setBuilding(null);
        setBuildError({
          label,
          color,
          message: err instanceof Error ? err.message : `${label} export failed`,
          key: pending.provider,
          releases: queued,
          name: pending.name,
        });
      }
    })();
  }, []);

  useEffect(() => {
    refresh();
    const h = () => refresh();
    window.addEventListener("pulsar-collection-change", h);
    // The navbar's Crate key and the sidebar. onRequest also takes a navbar
    // press made before this mounted (lib/events).
    const offOpenCrate = onRequest("pulsar-open-crate", (which) => setPanel(which));
    return () => {
      window.removeEventListener("pulsar-collection-change", h);
      offOpenCrate();
    };
  }, []);

  // Everything in the crate is shown. Records without artwork used to be
  // filtered out of the view — but not out of the crate, its tab count, or the
  // export — so the panel could read "Empty crate" while exporting two records.
  // A coverless record is drawn as a cassette J-card now (see <Artwork>).
  const items = panel === "favorites" ? favs : activeCrate?.releases ?? [];
  // The video sheet is about the crate it was opened on. Closing the panel,
  // switching crate or to Favorites, or emptying the crate closes it for good;
  // a bare flag outlived all of those and reopened the sheet by itself the
  // next time records showed. Adjusted during render, React's pattern for
  // state that follows other state.
  const videoKey = panel ? `${panel}:${panel === "favorites" ? "" : activeCrate?.id ?? ""}` : null;
  if (videoFor !== null && (videoFor !== videoKey || items.length === 0)) setVideoFor(null);
  const videoOpen = videoFor !== null;

  async function shareRelease(r: Release) {
    const url = typeof window !== "undefined" ? window.location.href : "";
    try {
      if (navigator.share) await navigator.share({ title: `${r.title} — ${r.artist}`, text: "Found on PULSAR", url });
      else await navigator.clipboard.writeText(url);
    } catch {
      /* cancelled */
    }
  }

  // ── Crate export → a playlist on the DSP of choice ──────────────
  const crateName = () =>
    panel === "favorites" ? "PULSAR Favorites" : activeCrate?.name ?? "PULSAR Crate";
  const asLines = (list: Release[] = items) => list.map((r) => `${r.artist} — ${r.title}`).join("\n");

  const download = (filename: string, text: string, type = "text/plain") => {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    // In the document, and the URL kept alive a moment: Safari and Firefox
    // ignore a click on a detached anchor, and revoking the blob URL in the same
    // tick could cancel the download before it started.
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const downloadCsv = (list: Release[] = items, name: string = crateName()) => {
    const esc = (v: string) => `"${(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      "Title,Artist,Album",
      ...list.map((r) => [esc(r.clean_title || r.title), esc(r.artist), esc(r.clean_title || r.title)].join(",")),
    ].join("\n");
    download(`${name}.csv`, rows, "text/csv");
    // Both CSV routes (the sheet's CSV key and a service's fallback) end here,
    // so a CSV counts as an export once. An empty crate exports nothing.
    if (list.length) emit("pulsar-export-done", { provider: "csv", count: list.length });
  };

  const copyList = async () => {
    try {
      await navigator.clipboard.writeText(asLines());
      flash("Crate copied to clipboard");
    } catch {
      download(`${crateName()}.txt`, asLines());
      flash("Crate downloaded as text");
    }
  };

  // Where each DSP lets you build/import a playlist.
  const DSP_HOME: Record<string, string> = {
    spotify: "https://open.spotify.com/collection/playlists",
    apple_music: "https://music.apple.com/library/playlists",
    tidal: "https://tidal.com/my-collection/playlists",
    soundcloud: "https://soundcloud.com/you/library",
    youtube_music: "https://music.youtube.com/library/playlists",
    // Boomplay had no entry, so its fallback opened Pulsar itself in a new tab.
    boomplay: "https://www.boomplay.com/",
  };

  // Copy the tracklist + drop a CSV, then open the service's playlist area so
  // the list can be pasted / imported. Used for DSPs without an open write API,
  // or as a graceful fallback when real creation isn't possible.
  const csvFallback = (key: string, label: string, list: Release[] = items, name: string = crateName()) => {
    // Everything here starts synchronously inside the tap. window.open used to
    // run after an `await` on the clipboard, by which point the click's user
    // activation was spent and browsers blocked the new tab.
    const copied = navigator.clipboard?.writeText(asLines(list)).then(
      () => true,
      () => false
    );
    downloadCsv(list, name);
    if (DSP_HOME[key]) window.open(DSP_HOME[key], "_blank", "noopener,noreferrer");
    setExporting(false);
    void Promise.resolve(copied).then((ok) =>
      flash(ok ? `Tracklist copied + CSV downloaded for ${label}` : `CSV downloaded for ${label}`)
    );
  };

  // Create the real playlist on the chosen DSP (Spotify / YouTube / Apple).
  const buildDsp = async (key: string, label: string, color: string, releases: Release[], name: string) => {
    setExporting(false);
    const myBuild = ++buildSeq.current;
    const isCancelled = () => cancelledBuild.current === myBuild;
    setBuilding({ done: 0, total: releases.length, label, color, current: releases[0] ?? null, recent: [] });
    try {
      const result = await exportCrate(key, name, releases, (done, total) => {
        // Cancel takes effect at the next record: the provider is still
        // matching, nothing has been created yet, and throwing here stops it.
        if (isCancelled()) throw new BuildCancelled();
        setBuilding({
          done,
          total,
          label,
          color,
          // The one just matched drives the record label; the next one is what
          // we're about to work on.
          current: releases[done] ?? releases[done - 1] ?? null,
          // Newest first — the overlay stacks them as they land.
          recent: releases.slice(Math.max(0, done - 6), done).reverse(),
        });
      });
      if (isCancelled()) return; // the user already closed it
      setBuilding(null);
      if (result === "redirecting") return; // navigating to the DSP's consent screen
      setBuilt(result);
    } catch (err) {
      // A cancelled build leaves without touching state: the overlay was
      // closed on Cancel, and another build may own it by now.
      if (isCancelled() || err instanceof BuildCancelled) return;
      setBuilding(null);
      // A 2.6s toast followed by a surprise CSV download reads as "export is
      // broken". Show a card that says what went wrong and let the user choose
      // the CSV fallback deliberately.
      setBuildError({
        label,
        color,
        message: err instanceof Error ? err.message : `Couldn't create the playlist on ${label}.`,
        key,
        releases,
        name,
      });
    }
  };

  const exportTo = async (key: string, label: string) => {
    // One build at a time: a second would race the first for the same
    // playlist name, or fire a second consent redirect that kills the first.
    if (building) return;
    const plat = PLATFORMS.find((p) => p.key === key);
    // DSPs with an open API build the playlist right on the account.
    if (providerConfigured(key)) {
      await buildDsp(key, label, plat?.color ?? "#1DB954", items, crateName());
      return;
    }
    // Everyone else: copy the tracklist + CSV, then open their playlists.
    csvFallback(key, label);
  };

  return (
    <>
      <CratePanel
        tab={panel}
        onTab={(t) => {
          setExporting(false);
          setPanel(t);
        }}
        onClose={() => {
          setExporting(false);
          setPanel(null);
        }}
        onOpen={onOpen}
        crates={crates}
        crateId={activeCrateId}
        onCrate={(id) => {
          refresh();
          setActiveCrateId(id);
        }}
        favorites={favs}
        items={items}
        name={crateName()}
        suggestions={suggestions}
        exporting={exporting}
        onExport={() => setExporting(true)}
        onExportDone={() => setExporting(false)}
        onVideo={() => setVideoFor(videoKey)}
        onShare={shareRelease}
        exportSheet={
          <ExportSheet
            count={items.length}
            crateName={crateName()}
            // The share card draws exactly these. Without them it had to find
            // the crate in storage by name and count, and "Crate 3" can exist
            // twice after a delete.
            records={items}
            cfgTick={cfgTick}
            onPick={exportTo}
            onCopy={copyList}
            onCsv={() => {
              downloadCsv();
              flash("CSV downloaded");
            }}
            onCopyRedirect={() => {
              navigator.clipboard
                ?.writeText(`${window.location.origin}/`)
                .then(() => flash("Redirect URI copied"))
                .catch(() => {});
            }}
          />
        }
      >
        <AnimatePresence>
          {videoOpen && items.length > 0 && (
            <CrateVideoFrame key="video" crateName={crateName()} releases={items} onClose={() => setVideoFor(null)} />
          )}
        </AnimatePresence>
      </CratePanel>

      {/* live playlist build progress (any DSP) */}
      <Portal>
      <AnimatePresence>
        {building && (
          <PlaylistBuildOverlay
            done={building.done}
            total={building.total}
            label={building.label}
            color={building.color}
            current={building.current}
            recent={building.recent}
            Icon={PLATFORMS.find((p) => p.label === building.label)?.Icon}
            onCancel={() => {
              cancelledBuild.current = buildSeq.current;
              flash("Export cancelled — nothing was created");
              // An Apple sign-in popup may never call back; free the screen now.
              setBuilding(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* playlist created — success card (any DSP) */}
      <AnimatePresence>
        {built && (() => {
          const plat = PLATFORMS.find((p) => p.key === built.provider);
          const color = plat?.color ?? "#1DB954";
          const label = plat?.label ?? "your DSP";
          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setBuilt(null)}
              className="fixed inset-0 z-[70] flex items-center justify-center bg-deck/85"
            >
              <motion.div
                initial={{ scale: 0.9, y: 10 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="w-[min(88vw,360px)] rounded-2xl border bg-deck-800 p-6 text-center"
                style={{ borderColor: `${color}66`, boxShadow: "0 24px 60px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.15)" }}
              >
                {/* celebratory burst behind the badge */}
                <div className="relative mx-auto mb-3 h-12 w-12">
                  {!reduceMotion && [...Array(10)].map((_, i) => {
                    const a = (i / 10) * Math.PI * 2;
                    return (
                      <motion.span
                        key={i}
                        className="absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: i % 2 ? color : "#ffffff" }}
                        initial={{ x: -3, y: -3, opacity: 0, scale: 0 }}
                        animate={{
                          x: Math.cos(a) * 46 - 3,
                          y: Math.sin(a) * 46 - 3,
                          opacity: [0, 1, 0],
                          scale: [0, 1, 0.4],
                        }}
                        transition={{ duration: 0.9, delay: 0.12 + i * 0.02, ease: "easeOut" }}
                      />
                    );
                  })}
                  <motion.span
                    initial={{ scale: 0, rotate: -140 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{ type: "spring", stiffness: 300, damping: 16, delay: 0.05 }}
                    className="absolute inset-0 flex items-center justify-center rounded-full text-deck"
                    style={{ backgroundColor: color, boxShadow: `0 0 34px ${color}80` }}
                  >
                    {plat?.Icon?.() ?? null}
                  </motion.span>
                </div>
                <motion.p
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.22, duration: 0.3 }}
                  className="text-base font-bold text-ink"
                >
                  Playlist created
                </motion.p>
                <motion.p
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.3, duration: 0.3 }}
                  className="mt-1 text-[13px] leading-relaxed text-ink/70"
                >
                  “{built.name}” is now on your {label} with{" "}
                  <span style={{ color }}>
                    {built.trackCount} track{built.trackCount === 1 ? "" : "s"}
                  </span>{" "}
                  from {built.addedReleases} of {built.totalReleases} record
                  {built.totalReleases === 1 ? "" : "s"}.
                </motion.p>
                {/* It stopped early but kept what it made (a quota ran out). */}
                {built.note && (
                  <p className="mt-2 rounded-lg border border-sport/30 bg-sport/10 px-3 py-2 text-left text-[13px] leading-relaxed text-sport">
                    {built.note}
                  </p>
                )}
                {/* "3 not found" told you there was a gap but not where. */}
                {built.unmatched && built.unmatched.length > 0 && (
                  <details className="mt-2 text-left">
                    <summary className="cursor-pointer text-[13px] font-semibold text-ink-400 hover:text-ink">
                      {built.unmatched.length} not found on {label}
                    </summary>
                    <ul className="mt-1.5 max-h-32 space-y-0.5 overflow-y-auto pl-1 text-[13px] text-ink-400">
                      {built.unmatched.map((u) => (
                        <li key={u} className="truncate">· {u}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="mt-4 flex gap-2">
                  <a
                    href={built.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 rounded-full py-2.5 text-[13px] font-semibold text-deck transition-transform hover:scale-105"
                    style={{ backgroundColor: color }}
                  >
                    Open in {label}
                  </a>
                  <button
                    onClick={() => setBuilt(null)}
                    className="rounded-full border border-white/15 px-4 py-2.5 text-[13px] font-semibold text-ink/75 hover:text-ink"
                  >
                    Done
                  </button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* export failed — explain, and offer the CSV route as a choice */}
      <AnimatePresence>
        {buildError && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setBuildError(null)}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-deck/85 p-4"
          >
            <motion.div
              initial={{ scale: 0.92, y: 10 }}
              // A small head-shake: "no" without an alarm.
              animate={reduceMotion ? { scale: 1, y: 0 } : { scale: 1, y: 0, x: [0, -7, 6, -4, 2, 0] }}
              transition={{ x: { duration: 0.45, delay: 0.12 }, default: { type: "spring", stiffness: 420, damping: 30 } }}
              exit={{ scale: 0.92, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-[min(92vw,380px)] rounded-2xl border border-vu/40 bg-deck-800 p-6 text-center"
              style={{ boxShadow: "0 24px 60px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.15)" }}
            >
              <p className="text-base font-bold text-ink">
                {buildError.label} export failed
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-ink/75">
                {buildError.message}
              </p>
              {/* A permission/session failure can't be retried with the same
                  token — reconnecting (possibly as a different account) is the
                  action that actually resolves it, so lead with that. */}
              {/* The fix lives in THIS service's developer console. These were
                  hard-coded to Spotify, so an Apple or YouTube failure sent the
                  user to the wrong dashboard. */}
              {/403|refused|expired|sign-in|session|token|configured|approved/i.test(buildError.message) &&
                DEV_CONSOLE[buildError.key] && (
                <a
                  href={DEV_CONSOLE[buildError.key]!.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-block text-[13px] font-semibold underline decoration-dotted underline-offset-4"
                  style={{ color: buildError.color }}
                >
                  {DEV_CONSOLE[buildError.key]!.label} ↗
                </a>
              )}
              <div className="mt-5 flex flex-col gap-2">
                {/403|refused|expired|sign-in|session|approved/i.test(buildError.message) && (
                  <button
                    onClick={async () => {
                      const e = buildError;
                      await disconnectProvider(e.key); // force a fresh consent screen
                      setBuildError(null);
                      buildDsp(e.key, e.label, e.color, e.releases, e.name);
                    }}
                    className="min-h-[44px] rounded-full py-2.5 text-[13px] font-semibold text-deck transition-transform hover:scale-105"
                    style={{ backgroundColor: buildError.color }}
                  >
                    Reconnect to {buildError.label}
                  </button>
                )}
                <button
                  onClick={() => {
                    const e = buildError;
                    setBuildError(null);
                    buildDsp(e.key, e.label, e.color, e.releases, e.name);
                  }}
                  className="min-h-[44px] rounded-full border py-2.5 text-[13px] font-semibold transition-colors hover:bg-white/[0.06]"
                  style={{ borderColor: `${buildError.color}66`, color: buildError.color }}
                >
                  Try again
                </button>
                <button
                  onClick={() => {
                    const e = buildError;
                    setBuildError(null);
                    csvFallback(e.key, e.label, e.releases, e.name);
                  }}
                  className="min-h-[44px] rounded-full border border-white/15 py-2.5 text-[13px] font-semibold text-ink/70 hover:text-ink"
                >
                  Download CSV instead
                </button>
                <button
                  onClick={() => setBuildError(null)}
                  className="py-1 text-[13px] font-semibold text-ink/65 hover:text-ink/70"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* export toast */}
      <AnimatePresence>
        {toast && (
          // Centred by the flex wrapper, not by -translate-x-1/2 on the toast:
          // framer-motion writes `transform` to animate y and that wiped the
          // translate, so the toast sat with its left edge at mid-screen.
          <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--player-h,0px)_+_1.5rem)] z-[80] flex justify-center px-4">
            <motion.div
              role="status"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="max-w-[min(92vw,26rem)] rounded-2xl border border-lcd/40 bg-deck/95 px-4 py-2 text-center text-[13px] font-bold tracking-wide text-lcd"
            >
              {toast}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      </Portal>
    </>
  );
}
