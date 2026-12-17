"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Heart, X, Trash2, Sparkles, Shuffle, Play, Share2, Upload, Plus, Pencil, Clapperboard } from "lucide-react";
import { CrateIcon } from "./CrateIcon";
import type { Release } from "@/lib/types";
import type { MediaFormat } from "@/lib/format";
import {
  getFavorites,
  getPlaylist,
  toggleFavorite,
  getCrates,
  createCrate,
  renameCrate,
  deleteCrate,
  removeFromCrate,
  type Crate,
} from "@/lib/collection";
import { PhysicalMedia } from "./PhysicalMedia";
import { PLATFORMS } from "./platforms";
import { usePlayer } from "./player/PlayerProvider";
import { useScrollLock } from "@/lib/useScrollLock";
import { useDialog } from "@/lib/useDialog";
import { useBackClose } from "@/lib/useBackClose";
import { DUR, useReducedMotion } from "@/lib/motion";
import { Portal } from "./Portal";
import { useIsTouch } from "@/lib/useIsTouch";
import { PlaylistBuildOverlay } from "./PlaylistBuildOverlay";
import { ExportSheet } from "./ExportSheet";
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
import { emit, onRequest, request } from "@/lib/events";
// The recap video sheet: its frame is light and drawn at once; Remotion's
// Player and the composition inside it are fetched the first time Video is
// pressed (or hovered), and a failed fetch is a retryable message in the
// sheet rather than an error that takes the page down.
import { CrateVideoFrame, preloadCrateVideo } from "./CrateVideoFrame";

interface FloatingDockProps {
  format: MediaFormat;
  onOpen: (r: Release) => void;
}

type Panel = "favorites" | "playlist" | null;

/**
 * Floating 3D dock (bottom-right): heart, playlist, share. Opens a
 * "crate" panel where the collection is displayed as physical media.
 */
/** Where each service's own fixes live — linked from the export error card. */
const DEV_CONSOLE: Record<string, { url: string; label: string } | undefined> = {
  spotify: { url: "https://developer.spotify.com/dashboard", label: "Open Spotify dashboard" },
  youtube_music: { url: "https://console.cloud.google.com/apis/credentials", label: "Open Google Cloud credentials" },
  tidal: { url: "https://developer.tidal.com/dashboard", label: "Open TIDAL developer portal" },
  apple_music: { url: "https://developer.apple.com/account/resources/authkeys/list", label: "Open Apple Developer keys" },
};

/** Thrown from the progress callback to stop a build the user cancelled. */
class BuildCancelled extends Error {}

export function FloatingDock({ format, onOpen }: FloatingDockProps) {
  const { shuffle, toggleShuffle, play } = usePlayer();
  const reduceMotion = useReducedMotion();
  // Each build gets an id; Cancel marks THAT build. A single boolean was reset
  // by the next build, which un-cancelled a build still running.
  const buildSeq = useRef(0);
  const cancelledBuild = useRef(0);
  const [panel, setPanel] = useState<Panel>(null);
  // Lock background scroll while the crate sheet is open (mobile).
  useScrollLock(Boolean(panel));
  const dialogRef = useDialog<HTMLDivElement>(Boolean(panel));
  useBackClose(Boolean(panel), () => setPanel(null));
  // Hover never fires on touch, so play / favourite / share / remove would be
  // permanently hidden on a phone — reveal them instead.
  const isTouch = useIsTouch();
  const reveal = isTouch ? "opacity-100" : "opacity-0 group-hover:opacity-100";

  // Tell the navbar the crate sheet is open so its buttons move clear of the
  // panel's header (otherwise Crate/Selector sit on top of Export).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pulsar-crate-open", { detail: Boolean(panel) }));
  }, [panel]);
  const [favs, setFavs] = useState<Release[]>([]);
  const [list, setList] = useState<Release[]>([]);
  const [crates, setCrates] = useState<Crate[]>([]);
  const [activeCrateId, setActiveCrateId] = useState<string>("default");
  const [renaming, setRenaming] = useState(false);
  // When the navbar hides on scroll-down, the Selector + Shuffle buttons
  // relocate here, stacking above the dock buttons.
  const [navHidden, setNavHidden] = useState(false);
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
  // The sheet and the result/error cards sit OVER the crate panel. Without
  // their own entries, Escape and Back skipped them and closed the panel
  // underneath while they stayed on screen.
  useBackClose(exporting, () => setExporting(false));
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
  // Hide the floating dock while the album/tracklist panel is open so it never
  // covers the tracklist's text/icons (especially on mobile).
  const [detailOpen, setDetailOpen] = useState(false);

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
    setList(getPlaylist());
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
    const onNavHidden = (e: Event) => setNavHidden((e as CustomEvent<boolean>).detail);
    const onDetail = (e: Event) => setDetailOpen((e as CustomEvent<boolean>).detail);
    window.addEventListener("pulsar-collection-change", h);
    // The navbar's Crate key and the sidebar. onRequest also takes a navbar
    // press made before this mounted (lib/events).
    const offOpenCrate = onRequest("pulsar-open-crate", (which) => setPanel(which));
    window.addEventListener("pulsar-nav-hidden", onNavHidden);
    window.addEventListener("pulsar-detail-open", onDetail);
    return () => {
      window.removeEventListener("pulsar-collection-change", h);
      offOpenCrate();
      window.removeEventListener("pulsar-nav-hidden", onNavHidden);
      window.removeEventListener("pulsar-detail-open", onDetail);
    };
  }, []);

  // Everything in the crate is shown. Records without artwork used to be
  // filtered out of the view — but not out of the crate, its tab count, or the
  // export — so the panel could read "Empty crate" while exporting two records.
  // A coverless record is drawn as a cassette J-card now (see <Artwork>).
  const items = panel === "favorites" ? favs : activeCrate?.releases ?? [];
  const favIds = new Set(favs.map((f) => f.id));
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
      {/* the dock — rides higher when the bottom search bar is showing, and
          hides entirely while the album panel is open so it never overlaps the
          tracklist's text/icons */}
      <div
        className={`fixed right-4 z-40 flex flex-col items-end gap-2 transition-all duration-300 ${
          detailOpen || panel ? "pointer-events-none translate-x-6 opacity-0" : "opacity-100"
        } ${
          // Offsets from the transport's measured height, not a guess at it.
          navHidden ? "bottom-[calc(var(--player-h,0px)_+_128px)]" : "bottom-[calc(var(--player-h,0px)_+_20px)]"
        }`}
      >
        {/* Curator flies in when the navbar hides. Shuffle also lives here on
            touch permanently — the navbar reveals it on a 2s hover, which a
            phone can never perform. */}
        <AnimatePresence>
          {(navHidden || isTouch) && (
            <>
              {navHidden && (
              <motion.button
                key="curator"
                initial={{ opacity: 0, y: -18, scale: 0.6 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -18, scale: 0.6 }}
                transition={{ type: "spring", stiffness: 500, damping: 30 }}
                onClick={() => request("pulsar-ai-activate")}
                aria-label="Curator"
                className="flex h-14 w-14 items-center justify-center rounded-full"
                style={{
                  background: "var(--grad-transport)",
                  boxShadow: "0 6px 18px rgba(242,102,44,0.5), inset 0 1px 0 rgba(255,255,255,0.3)",
                }}
              >
                <Sparkles size={22} className="text-deck" />
              </motion.button>
              )}
              <motion.button
                key="shuffle"
                initial={{ opacity: 0, y: -14, scale: 0.6 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -14, scale: 0.6 }}
                transition={{ type: "spring", stiffness: 500, damping: 30, delay: 0.04 }}
                onClick={() => toggleShuffle()}
                aria-label="Shuffle to your top picks"
                aria-pressed={shuffle}
                className="flex h-14 w-14 items-center justify-center rounded-full"
                style={{
                  background: shuffle
                    ? "linear-gradient(160deg, #f4d780, #d4af37)"
                    : "linear-gradient(160deg, #3a3320, #201c10)",
                  boxShadow: shuffle
                    ? "0 6px 18px rgba(212,175,55,0.6), inset 0 1px 0 rgba(255,255,255,0.4)"
                    : "0 6px 16px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.12)",
                }}
              >
                <Shuffle size={20} className={shuffle ? "text-[#2a2410]" : "text-[#e8c66a]"} />
              </motion.button>
            </>
          )}
        </AnimatePresence>

        <DockButton
          label="Your crate"
          count={list.length}
          active={panel === "playlist"}
          reduce={reduceMotion}
          onClick={() => setPanel(panel === "playlist" ? null : "playlist")}
        >
          {(active) => <CrateIcon size={22} filled className={active ? "text-[#7a4a1f]" : "text-[#c08a4e]"} />}
        </DockButton>
        <DockButton
          label="Your favorites"
          count={favs.length}
          active={panel === "favorites"}
          reduce={reduceMotion}
          onClick={() => setPanel(panel === "favorites" ? null : "favorites")}
        >
          {(active) => <Heart size={22} className={active ? "text-deck" : "text-ink/85"} />}
        </DockButton>
      </div>

      {/* crate panel — portalled to <body> so it escapes `main`'s z-10
          stacking context and genuinely sits above the navbar / player bar */}
      <Portal>
      <AnimatePresence>
        {panel && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPanel(null)}
              className="fixed inset-0 z-[54] bg-deck/80 backdrop-blur-md"
            />
            <motion.div
              ref={dialogRef}
              role="dialog"
              aria-label="Your crate"
              // Under reduced motion the panel fades in where it sits instead
              // of rising from below the screen.
              initial={reduceMotion ? { opacity: 0 } : { y: "100%" }}
              animate={reduceMotion ? { opacity: 1 } : { y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { y: "100%" }}
              transition={reduceMotion ? { duration: DUR.instant } : { type: "spring", stiffness: 340, damping: 36 }}
              // Grows while the export or video sheet is open: at 55% of a phone
              // screen the sheet's four services, CSV keys and setup notes were a
              // cramped scroll inside a scroll, and the preview a postage stamp.
              className={`crate-weave fixed inset-x-0 bottom-0 z-[55] flex transition-[height] duration-300 ease-settle ${exporting || videoOpen ? "h-[92dvh]" : "h-[55dvh]"} flex-col rounded-t-2xl border-t-2 border-[#5a3d24]/70 pb-[env(safe-area-inset-bottom)] lg:inset-x-auto lg:right-0 lg:top-0 lg:h-full lg:w-1/2 lg:rounded-none lg:border-l-2 lg:border-t-0 lg:pb-0`}
            >
              <div className="border-b border-white/10 px-5 py-4">
                <div className="flex items-center justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-[9px] font-bold uppercase tracking-[0.3em] text-ink/40">
                      {panel === "favorites" ? "Favorites" : "Crate"}
                    </p>
                    {panel === "favorites" ? (
                      <h3 className="text-lg font-bold uppercase tracking-tight text-ink">
                        Loved · {items.length}
                      </h3>
                    ) : renaming ? (
                      <input
                        autoFocus
                        defaultValue={activeCrate?.name}
                        onBlur={(e) => {
                          renameCrate(activeCrateId, e.target.value);
                          setRenaming(false);
                          refresh();
                        }}
                        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                        className="w-full rounded-md border border-white/20 bg-white/[0.06] px-2 py-1 text-lg font-bold uppercase tracking-tight text-ink focus:outline-none"
                      />
                    ) : (
                      <button
                        onClick={() => setRenaming(true)}
                        // max-w-full: a button sizes to its content, so without it the
                        // name ran under the header's buttons instead of truncating.
                        className="flex max-w-full items-center gap-2 text-left text-lg font-bold uppercase tracking-tight text-ink"
                      >
                        <span className="truncate">{activeCrate?.name ?? "Crate"} · {items.length}</span>
                        <Pencil size={12} className="flex-shrink-0 text-ink/30" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-2">
                    {items.length > 0 && (
                      <button
                        onClick={() => setVideoFor(videoKey)}
                        // Start the ~270 kB of Player and composition on the
                        // way to the tap, so the preview is usually there by
                        // the time the sheet is. Not on focus: opening
                        // Favorites focuses this key (the first control in the
                        // header), which would fetch it on every open.
                        onPointerEnter={preloadCrateVideo}
                        aria-label={`Make a recap video of ${items.length} record${items.length === 1 ? "" : "s"}`}
                        // Icon-only on a phone: with Export and Close beside it there
                        // is no room left for the crate's name otherwise.
                        className="relative z-10 flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full border border-sony/50 bg-sony/15 px-3 py-2.5 text-[11px] font-bold uppercase tracking-widest text-sony transition-colors hover:bg-sony/25 active:scale-95 sm:px-3.5"
                      >
                        <Clapperboard size={15} />
                        <span className="hidden sm:inline">Video</span>
                      </button>
                    )}
                    {items.length > 0 && (
                      <button
                        onClick={() => setExporting(true)}
                        aria-label={`Export ${items.length} to a playlist`}
                        className="relative z-10 flex min-h-[44px] items-center gap-1.5 rounded-full border border-lcd/50 bg-lcd/15 px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest text-lcd transition-colors hover:bg-lcd/25 active:scale-95"
                      >
                        <Upload size={15} />
                        Export
                      </button>
                    )}
                    <button
                      onClick={() => setPanel(null)}
                      aria-label="Close"
                      className="flex h-11 w-11 items-center justify-center rounded-full text-ink/60 hover:bg-white/10 hover:text-ink"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </div>

                {/* crate tabs — switch between your many crates + new / delete */}
                {panel === "playlist" && (
                  <div className="scrollbar-none mt-3 flex items-center gap-1.5 overflow-x-auto">
                    {crates.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => setActiveCrateId(c.id)}
                        className={`relative flex-shrink-0 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wide transition-colors ${
                          c.id === activeCrateId
                            ? "border-[#c08a4e]/60 text-[#e0b070]"
                            : "border-white/[0.12] text-ink/50 hover:text-ink"
                        }`}
                      >
                        {/* the lit tab slides between crates */}
                        {c.id === activeCrateId && (
                          <motion.span
                            layoutId={reduceMotion ? undefined : "crate-tab"}
                            className="absolute inset-0 rounded-full bg-[#c08a4e]/15"
                            transition={{ type: "spring", stiffness: 480, damping: 38 }}
                          />
                        )}
                        <span className="relative">{c.name}</span>
                        <span className="relative ml-1.5 text-ink/40">{c.releases.length}</span>
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        const c = createCrate(`Crate ${crates.length + 1}`);
                        refresh();
                        setActiveCrateId(c.id);
                      }}
                      aria-label="New crate"
                      className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-white/15 text-ink/60 hover:border-white/40 hover:text-ink"
                    >
                      <Plus size={14} />
                    </button>
                    {crates.length > 1 && (
                      <button
                        onClick={() => {
                          deleteCrate(activeCrateId);
                          refresh();
                        }}
                        aria-label="Delete this crate"
                        className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-white/15 text-ink/50 hover:border-vu/50 hover:text-vu"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* export → playlist sheet */}
              <AnimatePresence>
                {exporting && (
                  <>
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      onClick={() => setExporting(false)}
                      className="absolute inset-0 z-10 bg-deck/70 backdrop-blur-sm"
                    />
                    <motion.div
                      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
                      transition={reduceMotion ? { duration: DUR.instant } : { type: "spring", stiffness: 460, damping: 34 }}
                      role="dialog"
                      aria-label="Export this crate"
                      className="absolute inset-x-3 bottom-3 top-16 z-20 overflow-y-auto overscroll-contain rounded-2xl border border-chrome-700/60 bg-[#151b21]/[0.98] p-4 backdrop-blur-2xl sm:inset-x-4 sm:bottom-auto sm:top-20 sm:max-h-[calc(100%-6rem)]"
                      style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,0.3), 0 24px 60px rgba(0,0,0,0.6)" }}
                    >
                      <ExportSheet
                        count={items.length}
                        crateName={crateName()}
                        // The share card draws exactly these. Without them it
                        // had to find the crate in storage by name and count,
                        // and "Crate 3" can exist twice after a delete.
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
                    </motion.div>
                  </>
                )}
              </AnimatePresence>

              {/* crate → recap video sheet */}
              <AnimatePresence>
                {videoOpen && items.length > 0 && (
                  <CrateVideoFrame
                    key="video"
                    crateName={crateName()}
                    releases={items}
                    onClose={() => setVideoFor(null)}
                  />
                )}
              </AnimatePresence>

              {items.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                  <p className="text-sm font-bold uppercase tracking-widest text-ink/40">
                    Empty {panel === "favorites" ? "loved" : "crate"}
                  </p>
                  {/* The instruction said "hover any album" — read almost
                      always on a phone, where there is no hover and the
                      controls are shown outright. It described a gesture the
                      reader could not perform. */}
                  <p className="max-w-[16rem] text-xs leading-relaxed text-ink/35">
                    {isTouch ? "Tap the " : "Hover any album and tap the "}
                    <span className="text-ink/60">
                      {panel === "favorites" ? "♥ heart" : "＋ plus"}
                    </span>
                    {isTouch ? " on any album" : ""} to add it here.
                  </p>
                </div>
              ) : (
                <div className="grid flex-1 grid-cols-2 content-start gap-3 overflow-y-auto p-4 sm:grid-cols-3">
                  <AnimatePresence mode="popLayout">
                  {items.map((r, i) => (
                    <motion.div
                      key={`${panel}-${activeCrateId}-${r.id}`}
                      layout={!reduceMotion}
                      // Records deal in when the panel opens or the crate tab
                      // changes; removing one shrinks it out and the rest close
                      // the gap instead of jumping.
                      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.94 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        scale: 1,
                        transition: { type: "spring", stiffness: 420, damping: 34, delay: Math.min(i, 12) * 0.025 },
                      }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.8, transition: { duration: 0.18 } }}
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      className="group relative"
                    >
                      <button
                        onClick={() => {
                          setPanel(null);
                          onOpen(r);
                        }}
                        className="block w-full"
                      >
                        <div className="relative aspect-square w-full overflow-hidden rounded-lg">
                          <PhysicalMedia
                            src={r.artwork_url}
                            artist={r.artist}
                            title={r.title}
                            format={format}
                            hovered={false}
                          />
                        </div>
                        <p className="mt-1 truncate text-[10px] font-bold uppercase text-ink">
                          {r.title}
                        </p>
                        <p className="truncate text-[9px] text-ink/50">{r.artist}</p>
                      </button>

                      {/* liquid-glass play triangle — like the home tiles */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          play(r);
                        }}
                        aria-label={`Play ${r.title}`}
                        // A small transport key in the corner. Centred, it sat on
                        // top of the cassette's label — on touch screens, where the
                        // controls are always shown, every title was covered.
                        className={`absolute bottom-[calc(2.4rem+6px)] right-1.5 flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#b84516] bg-transport text-deck shadow-key transition-opacity active:translate-y-px active:shadow-keyed ${reveal}`}
                      >
                        <Play size={14} className="ml-0.5" fill="currentColor" />
                      </button>

                      {/* home-style actions: heart · share · remove */}
                      <div className={`absolute right-1.5 top-1.5 flex gap-1 transition-opacity ${reveal}`}>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(r);
                          }}
                          aria-label={favIds.has(r.id) ? `Remove ${r.title} from favourites` : `Favourite ${r.title}`}
                          aria-pressed={favIds.has(r.id)}
                          className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-chrome-700/70 bg-deck/85 text-ink/70 backdrop-blur hover:text-vu"
                        >
                          <Heart size={13} className={favIds.has(r.id) ? "fill-vu text-vu" : ""} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            shareRelease(r);
                          }}
                          aria-label={`Share ${r.title}`}
                          className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-chrome-700/70 bg-deck/85 text-ink/70 backdrop-blur hover:text-ink"
                        >
                          <Share2 size={13} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (panel === "favorites") toggleFavorite(r);
                            else removeFromCrate(activeCrateId, r.id);
                          }}
                          aria-label={`Remove ${r.title} from ${panel === "favorites" ? "favourites" : "this crate"}`}
                          className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-chrome-700/70 bg-deck/85 text-ink/60 backdrop-blur hover:text-vu"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </motion.div>
                  ))}
                  </AnimatePresence>
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
      </Portal>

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
              className="fixed inset-0 z-[70] flex items-center justify-center bg-deck/85 backdrop-blur-md"
            >
              <motion.div
                initial={{ scale: 0.9, y: 10 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="w-[min(88vw,360px)] rounded-2xl border bg-[#1a2027]/[0.97] p-6 text-center"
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
                  className="text-base font-bold uppercase tracking-wide text-ink"
                >
                  Playlist created
                </motion.p>
                <motion.p
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.3, duration: 0.3 }}
                  className="mt-1 text-[12px] leading-relaxed text-ink/55"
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
                  <p className="mt-2 rounded-lg border border-sport/30 bg-sport/10 px-3 py-2 text-left text-[11px] leading-relaxed text-sport">
                    {built.note}
                  </p>
                )}
                {/* "3 not found" told you there was a gap but not where. */}
                {built.unmatched && built.unmatched.length > 0 && (
                  <details className="mt-2 text-left">
                    <summary className="cursor-pointer text-[11px] font-bold uppercase tracking-widest text-ink-400 hover:text-ink">
                      {built.unmatched.length} not found on {label}
                    </summary>
                    <ul className="mt-1.5 max-h-32 space-y-0.5 overflow-y-auto pl-1 text-[11px] text-ink-400">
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
                    className="flex-1 rounded-full py-2.5 text-[11px] font-bold uppercase tracking-widest text-deck transition-transform hover:scale-105"
                    style={{ backgroundColor: color }}
                  >
                    Open in {label}
                  </a>
                  <button
                    onClick={() => setBuilt(null)}
                    className="rounded-full border border-white/15 px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest text-ink/60 hover:text-ink"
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
            className="fixed inset-0 z-[70] flex items-center justify-center bg-deck/85 p-4 backdrop-blur-md"
          >
            <motion.div
              initial={{ scale: 0.92, y: 10 }}
              // A small head-shake: "no" without an alarm.
              animate={reduceMotion ? { scale: 1, y: 0 } : { scale: 1, y: 0, x: [0, -7, 6, -4, 2, 0] }}
              transition={{ x: { duration: 0.45, delay: 0.12 }, default: { type: "spring", stiffness: 420, damping: 30 } }}
              exit={{ scale: 0.92, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-[min(92vw,380px)] rounded-2xl border border-vu/40 bg-[#1a2027]/[0.97] p-6 text-center"
              style={{ boxShadow: "0 24px 60px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.15)" }}
            >
              <p className="text-base font-bold uppercase tracking-wide text-ink">
                {buildError.label} export failed
              </p>
              <p className="mt-2 text-[12px] leading-relaxed text-ink/60">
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
                  className="mt-3 inline-block text-[11px] font-bold uppercase tracking-widest underline decoration-dotted underline-offset-4"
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
                    className="min-h-[44px] rounded-full py-2.5 text-[11px] font-bold uppercase tracking-widest text-deck transition-transform hover:scale-105"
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
                  className="min-h-[44px] rounded-full border py-2.5 text-[11px] font-bold uppercase tracking-widest transition-colors hover:bg-white/[0.06]"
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
                  className="min-h-[44px] rounded-full border border-white/15 py-2.5 text-[11px] font-bold uppercase tracking-widest text-ink/70 hover:text-ink"
                >
                  Download CSV instead
                </button>
                <button
                  onClick={() => setBuildError(null)}
                  className="py-1 text-[10px] font-bold uppercase tracking-widest text-ink/40 hover:text-ink/70"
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
              className="max-w-[min(92vw,26rem)] rounded-2xl border border-lcd/40 bg-deck/95 px-4 py-2 text-center text-[11px] font-bold tracking-wide text-lcd backdrop-blur"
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

/**
 * A dock key. When its count goes up — a record dropped into the crate from
 * anywhere in the app — the key hops and a "+1" floats off it, so adding
 * something gives feedback where the thing actually went. The count itself
 * rolls over rather than silently changing.
 */
function DockButton({
  label,
  count,
  active,
  reduce,
  onClick,
  children,
}: {
  label: string;
  count: number;
  active: boolean;
  reduce: boolean | null;
  onClick: () => void;
  children: (active: boolean) => React.ReactNode;
}) {
  const prev = useRef(count);
  const mountedAt = useRef(0);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    mountedAt.current = Date.now();
  }, []);
  useEffect(() => {
    // Only growth is news. The first read from storage also "grows" the count
    // from 0 shortly after mount; that isn't the listener adding anything.
    if (count > prev.current && Date.now() - mountedAt.current > 800) setBump((b) => b + 1);
    prev.current = count;
  }, [count]);

  return (
    <button
      onClick={onClick}
      aria-label={count > 0 ? `${label} (${count})` : label}
      className="glass group relative flex h-14 w-14 items-center justify-center rounded-full ring-1 ring-white/45 transition-transform hover:scale-110 active:scale-95"
      style={{
        background: active ? "rgba(255,255,255,0.92)" : "rgba(24,24,34,0.78)",
        boxShadow:
          "0 8px 24px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.4), inset 0 -2px 6px rgba(0,0,0,0.3)",
      }}
    >
      <motion.span
        key={bump}
        className="flex"
        initial={bump && !reduce ? { scale: 1, rotate: 0, y: 0 } : false}
        animate={bump && !reduce ? { scale: [1, 1.32, 0.92, 1], rotate: [0, -12, 8, 0], y: [0, -5, 0, 0] } : undefined}
        transition={{ duration: 0.55, ease: "easeOut" }}
      >
        {children(active)}
      </motion.span>
      {/* the ripple ring and the floating +1 */}
      <AnimatePresence>
        {bump > 0 && !reduce && (
          <motion.span
            key={`ring-${bump}`}
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-[#e0a45c]"
            initial={{ scale: 1, opacity: 0.8 }}
            animate={{ scale: 1.7, opacity: 0 }}
            transition={{ duration: 0.6, ease: "easeOut" }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {bump > 0 && !reduce && (
          <motion.span
            key={`plus-${bump}`}
            aria-hidden
            className="pointer-events-none absolute -top-2 left-1/2 -ml-3 w-6 text-center font-mono text-[11px] font-bold text-sport drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
            initial={{ y: 0, opacity: 0 }}
            animate={{ y: -22, opacity: [0, 1, 0] }}
            transition={{ duration: 0.9, ease: "easeOut" }}
          >
            +1
          </motion.span>
        )}
      </AnimatePresence>
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center overflow-hidden rounded-full bg-vu px-1 text-[9px] font-bold text-deck">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={count}
              initial={reduce ? { opacity: 0 } : { y: 9, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={reduce ? { opacity: 0 } : { y: -9, opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              {count}
            </motion.span>
          </AnimatePresence>
        </span>
      )}
    </button>
  );
}
