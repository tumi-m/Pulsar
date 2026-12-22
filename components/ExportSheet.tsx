"use client";

import { useEffect, useRef, useState } from "react";
import { useIsPresent } from "motion/react";
import { ChevronDown, ChevronRight, Copy, Download, Loader2, Share2 } from "lucide-react";
import { PLATFORMS } from "./platforms";
import { Segmented } from "./Segmented";
import { ensureDspConfig, madePlaylist, prepareAppleMusic, providerConfigured, providerMissing, type ExportDepth } from "@/lib/dsp";
import { emit, request } from "@/lib/events";
import { copySongs, hasAlbums, saveSongs } from "@/lib/exportFiles";
import type { Release } from "@/lib/types";

/**
 * "Export this": a crate, your favourites or a curated playlist, on its way to
 * a streaming service, a file, or a picture.
 *
 * It only asks. The playlist itself is made by ExportCenter, on every page, so
 * closing this sheet doesn't stop one.
 *
 * Two audiences, kept apart. A listener needs to know, per service, whether
 * Pulsar can build the playlist on their account. The site owner needs to know
 * exactly which setting is missing for each service; that lives in a collapsed
 * section so it never reads as instructions to a listener.
 */

interface Props {
  crateName: string;
  records: Release[];
  /** A playlist is on its way: the sheet's work is done. */
  onStarted?: () => void;
}

/** What each service needs before Pulsar can create playlists on it. */
const SETUP: Record<string, { console: string; consoleLabel: string; steps: string[] }> = {
  spotify: {
    console: "https://developer.spotify.com/dashboard",
    consoleLabel: "Spotify dashboard",
    steps: [
      "Create an app and set SPOTIFY_CLIENT_ID to its Client ID.",
      "Add the redirect URI below, exactly. Tick “Web API” under APIs used.",
      "Development mode allows up to 5 accounts (Users & Access), and the owner needs Premium.",
    ],
  },
  youtube_music: {
    console: "https://console.cloud.google.com/apis/credentials",
    consoleLabel: "Google Cloud credentials",
    steps: [
      "Enable YouTube Data API v3. Create an OAuth client of type “Web application”.",
      "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, and add the redirect URI below.",
      "Until Google verifies the app, add each account as a test user. The default quota covers roughly 65 tracks a day.",
    ],
  },
  tidal: {
    console: "https://developer.tidal.com/dashboard",
    consoleLabel: "TIDAL developer portal",
    steps: [
      "Request Open API access and set TIDAL_CLIENT_ID.",
      "Add the redirect URI below. Enable playlists.read, playlists.write, collection.read, user.read and search.read.",
    ],
  },
  apple_music: {
    console: "https://developer.apple.com/account/resources/authkeys/list",
    consoleLabel: "Apple Developer keys",
    steps: [
      "Create a MusicKit key (paid Apple Developer membership).",
      "Set APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY and APPLE_MUSIC_ENABLED=true.",
      "Listeners need an Apple Music subscription and must allow the sign-in pop-up.",
    ],
  },
};

const DEPTH_KEY = "pulsar_export_depth";
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function ExportSheet({ crateName, records, onStarted }: Props) {
  // Bumped when the live config arrives, so readiness is read again: a client
  // id set since this page loaded should count without a reload.
  const [, setCfg] = useState(0);
  const count = records.length;
  const live = PLATFORMS.filter((p) => providerConfigured(p.key));
  const rest = PLATFORMS.filter((p) => !providerConfigured(p.key));
  const albums = hasAlbums(records);
  const [depth, setDepth] = useState<ExportDepth>("albums");
  useEffect(() => {
    try {
      if (localStorage.getItem(DEPTH_KEY) === "songs") setDepth("songs");
    } catch {
      /* the default stands */
    }
  }, []);
  const pickDepth = (d: ExportDepth) => {
    setDepth(d);
    try {
      localStorage.setItem(DEPTH_KEY, d);
    } catch {
      /* ignore */
    }
  };
  const job = { name: crateName, releases: records, options: { depth: albums ? depth : ("albums" as const) } };

  useEffect(() => {
    let on = true;
    ensureDspConfig(true)
      .then(() => {
        if (!on) return;
        setCfg((n) => n + 1);
        // Warm MusicKit now, so Apple's sign-in can open inside the tap that
        // asks for it (see prepareAppleMusic).
        prepareAppleMusic();
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);

  const start = (provider: string) => {
    request("pulsar-export", { ...job, provider });
    onStarted?.();
  };

  /** Looking up tracklists for a file. */
  const [filing, setFiling] = useState<"csv" | "copy" | null>(null);
  const file = async (kind: "csv" | "copy") => {
    if (filing) return;
    setFiling(kind);
    try {
      request("pulsar-toast", await (kind === "csv" ? saveSongs(job) : copySongs(job)));
    } catch {
      request("pulsar-toast", "That didn't work. Check your connection and try again.");
    } finally {
      setFiling(null);
    }
  };

  const [card, setCard] = useState<{ state: "idle" | "busy" | "done" | "error"; msg: string }>({
    state: "idle",
    msg: "",
  });
  const drawing = card.state === "busy";
  const origin = typeof window !== "undefined" ? `${window.location.origin}/` : "/";

  // Closing the sheet cancels a card still drawing: otherwise the PNG lands,
  // or the share sheet pops up, a second after the listener dismissed it.
  // isPresent turns false as the exit animation starts, before the unmount.
  const draw = useRef<AbortController | null>(null);
  const present = useIsPresent();
  useEffect(() => {
    if (!present) draw.current?.abort();
  }, [present]);
  useEffect(() => () => draw.current?.abort(), []);

  // The card is drawn by /api/card and rasterised here; all of that loads on
  // the tap, so the sheet itself carries none of it.
  const shareCard = async () => {
    if (drawing) return;
    const ctl = new AbortController();
    draw.current = ctl;
    setCard({ state: "busy", msg: "Drawing your card…" });
    try {
      const cards = await import("@/lib/cards/client");
      const list = records;
      if (!list.length) throw new cards.CardError("This crate has no records to put on a card.");
      const outcome = await cards.shareCrateCard(crateName, list, ctl.signal);
      // Shared or saved is an export (quests count it); backing out of the
      // share sheet is not.
      if (outcome !== "cancelled") emit("pulsar-export-done", { provider: "share-card", count: list.length });
      setCard(
        outcome === "cancelled"
          ? { state: "idle", msg: "" }
          : { state: "done", msg: outcome === "shared" ? "Card shared." : "Card saved as a PNG." },
      );
    } catch (err) {
      if (ctl.signal.aborted) return;
      setCard({
        state: "error",
        msg:
          err instanceof Error && err.name === "CardError"
            ? err.message
            : "Couldn't make the card — check your connection and try again.",
      });
    }
  };

  return (
    <div>
      <p className="font-wide text-[24px] font-extrabold leading-tight tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">{crateName}</p>
      <p className="mt-1 text-[15px] text-ink/75">
        {count} {count === 1 ? "record" : "records"}
      </p>

      {albums && (
        <div className="mt-4">
          <Segmented<ExportDepth>
            label="How albums are exported"
            value={depth}
            onChange={pickDepth}
            options={[
              { id: "albums", label: "Whole albums" },
              { id: "songs", label: "One song each" },
            ]}
          />
        </div>
      )}

      {live.length > 0 && (
        <ul className="mt-4 grid gap-2">
          {live.map((p) => {
            const again = madePlaylist(p.key, crateName);
            return (
              <li key={p.key}>
                <button
                  type="button"
                  onClick={() => start(p.key)}
                  className="deck-key press-key flex min-h-[62px] w-full items-center gap-3.5 px-3.5 py-2.5 text-left"
                >
                  <span
                    className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: `${p.color}26`, color: p.color }}
                  >
                    <p.Icon />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] font-semibold leading-snug text-ink">{p.label}</span>
                    <span className="block text-[14px] leading-snug text-ink/75">
                      {again
                        ? "Updates the playlist you made before"
                        : p.key === "youtube_music" && count > 60
                          ? "Makes a playlist. YouTube allows about 65 records a day"
                          : "Makes a playlist on your account"}
                    </span>
                  </span>
                  <ChevronRight size={18} className="flex-shrink-0 text-ink/50" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => file("csv")}
          aria-disabled={filing !== null}
          className="deck-key press-key flex min-h-12 items-center justify-center gap-2 text-[14px] font-semibold aria-disabled:cursor-wait aria-disabled:opacity-70"
        >
          {filing === "csv" ? <Spinner /> : <Download size={16} aria-hidden />} {filing === "csv" ? "Finding songs…" : "Save as CSV"}
        </button>
        <button
          type="button"
          onClick={() => file("copy")}
          aria-disabled={filing !== null}
          className="deck-key press-key flex min-h-12 items-center justify-center gap-2 text-[14px] font-semibold aria-disabled:cursor-wait aria-disabled:opacity-70"
        >
          {filing === "copy" ? <Spinner /> : <Copy size={16} aria-hidden />} {filing === "copy" ? "Finding songs…" : "Copy songs"}
        </button>
        {/* aria-disabled, not disabled: disabling the focused key drops focus
            to <body>, throwing keyboard and screen-reader users out of the
            dialog. shareCard ignores presses while it draws. */}
        <button
          type="button"
          onClick={shareCard}
          aria-disabled={drawing}
          aria-busy={drawing}
          className="deck-key press-key col-span-2 flex min-h-12 items-center justify-center gap-2 text-[14px] font-semibold aria-disabled:cursor-wait aria-disabled:opacity-70"
        >
          {drawing ? <Spinner /> : <Share2 size={16} aria-hidden />}
          {drawing ? "Drawing card…" : "Share card"}
        </button>
      </div>
      {/* Always mounted, so screen readers announce the text when it changes.
          While drawing, the key's own label says so; this line is for them. */}
      <p
        role="status"
        className={
          drawing
            ? "sr-only"
            : card.msg
              ? `mt-2 text-[14px] leading-relaxed ${card.state === "error" ? "text-vu" : "text-lcd"}`
              : undefined
        }
      >
        {card.msg}
      </p>
      {rest.length > 0 && (
        <p className="mt-4 text-[14px] leading-relaxed text-ink/75">
          For {listed(rest.map((p) => p.label))}, save the CSV and drop it into{" "}
          <a href="https://www.tunemymusic.com" target="_blank" rel="noopener noreferrer" className="panel-link">
            TuneMyMusic
          </a>{" "}
          or{" "}
          <a href="https://soundiiz.com" target="_blank" rel="noopener noreferrer" className="panel-link">
            Soundiiz
          </a>
          . They put the songs on your account.
        </p>
      )}

      {/* ── For the site owner ─────────────────────────────────────── */}
      <details className="group mt-5 border-t border-white/10">
        <summary className="flex cursor-pointer list-none items-center min-h-12 justify-between text-[14px] font-semibold text-ink/80 hover:text-ink">
          Set up services (site owner)
          <ChevronDown size={13} className="transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-3 pb-3">
          <div>
            <p className="text-[13px] text-ink/80">Redirect URI to register (trailing slash included):</p>
            <button
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(origin)
                  .then(() => request("pulsar-toast", "Address copied"))
                  .catch(() => {})
              }
              className="mt-1 flex w-full items-center gap-2 overflow-hidden rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-2 text-left hover:border-white/25"
            >
              <Copy size={11} className="flex-shrink-0 text-ink/80" />
              <span className="truncate font-mono text-[13px] text-ink">{origin}</span>
            </button>
          </div>
          {PLATFORMS.filter((p) => SETUP[p.key]).map((p) => {
            const ready = providerConfigured(p.key);
            const missing = providerMissing(p.key);
            const setup = SETUP[p.key];
            return (
              <div key={p.key} className="border-t border-white/[0.06] pt-2.5">
                <p className="flex items-center gap-2 text-[13px] font-bold text-ink">
                  <span className={`h-1.5 w-1.5 rounded-full ${ready ? "bg-lcd" : "bg-vu"}`} />
                  {p.label}
                  <span className={`text-[13px] font-normal ${ready ? "text-lcd" : "text-ink/80"}`}>
                    {ready ? "ready" : missing.length ? `missing ${missing.join(", ")}` : "not configured"}
                  </span>
                </p>
                {!ready && (
                  <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[13px] leading-relaxed text-ink/80">
                    {setup.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                )}
                <a
                  href={setup.console}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block text-[13px] text-tps underline decoration-dotted underline-offset-2"
                >
                  {setup.consoleLabel} ↗
                </a>
              </div>
            );
          })}
          <p className="border-t border-white/[0.06] pt-2.5 text-[13px] leading-relaxed text-ink/70">
            Vercel applies environment variable changes only to new deployments — redeploy after
            setting them.
          </p>
        </div>
      </details>
    </div>
  );
}

function Spinner() {
  return <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />;
}
