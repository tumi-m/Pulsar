"use client";

import { useEffect, useRef, useState } from "react";
import { useIsPresent } from "motion/react";
import { ChevronRight, Copy, Download, Loader2, Share2 } from "lucide-react";
import { PLATFORMS } from "./platforms";
import { Segmented } from "./Segmented";
import { ensureDspConfig, madePlaylist, prepareAppleMusic, providerConfigured, type ExportDepth } from "@/lib/dsp";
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
 * What a service still needs before it can be offered here is the site owner's
 * business, and is on /admin (export/ServiceSetup).
 */

interface Props {
  crateName: string;
  records: Release[];
  /** A playlist is on its way: the sheet's work is done. */
  onStarted?: () => void;
}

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
      request("pulsar-toast", "That didn’t work. Check your connection and try again.");
    } finally {
      setFiling(null);
    }
  };

  const [card, setCard] = useState<{ state: "idle" | "busy" | "done" | "error"; msg: string }>({
    state: "idle",
    msg: "",
  });
  const drawing = card.state === "busy";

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
            : "Couldn’t make the card — check your connection and try again.",
      });
    }
  };

  return (
    <div>
      <p className="font-wide text-[24px] font-light leading-tight tracking-[-0.035em] text-ink [overflow-wrap:anywhere]">{crateName}</p>
      <p className="mt-1 text-[15px] text-ink/75">
        {count} {albums ? "record" : "song"}{count === 1 ? "" : "s"}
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
          <p className="mt-2 text-[14px] text-ink/75">{depth === "albums" ? "Every song on every album." : "The first song on each album."}</p>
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
                    <span className="block text-[16px] font-medium leading-snug text-ink">{p.label}</span>
                    <span className="block text-[14px] leading-snug text-ink/75">
                      {again
                        ? p.key === "spotify"
                          ? "Makes the playlist from last time match this one"
                          : "Updates the playlist you made before"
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
          className="deck-key press-key flex min-h-12 items-center justify-center gap-2 text-[14px] font-medium aria-disabled:cursor-wait aria-disabled:opacity-70"
        >
          {filing === "csv" ? <Spinner /> : <Download size={16} aria-hidden />} {filing === "csv" ? "Finding songs…" : "Save as CSV"}
        </button>
        <button
          type="button"
          onClick={() => file("copy")}
          aria-disabled={filing !== null}
          className="deck-key press-key flex min-h-12 items-center justify-center gap-2 text-[14px] font-medium aria-disabled:cursor-wait aria-disabled:opacity-70"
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
          className="deck-key press-key col-span-2 flex min-h-12 items-center justify-center gap-2 text-[14px] font-medium aria-disabled:cursor-wait aria-disabled:opacity-70"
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
              ? `mt-2 text-[14px] leading-relaxed ${card.state === "error" ? "text-rose" : "text-aqua"}`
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
    </div>
  );
}

function Spinner() {
  return <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />;
}
