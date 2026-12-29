"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Loader2, Pause, Play, Plus, Share2, X } from "lucide-react";
import { useCollectionState } from "@/lib/useCollectionState";
import { getCrates, importCrate } from "@/lib/collection";
import { request } from "@/lib/events";
import { lazyPanel } from "@/lib/lazyPanel";
import type { Mixtape, Song } from "@/lib/mixtapes";
import { useTrackState } from "@/lib/playerStore";
import type { QueueInit } from "@/lib/queue";
import { useAtHome } from "@/lib/useAtHome";
import { usePlate } from "@/lib/usePlate";
import { useSheetModule } from "@/lib/useSheetModule";
import { Artwork } from "../Artwork";
import { usePlayerActions, usePlayerState } from "../player/PlayerProvider";
import { TapeStage } from "./TapeStage";
import "./mixtapes.css";

/** Side A is the first six. */
const SIDE = 6;

const ExportSheet = lazyPanel(() => import("../ExportSheet").then((m) => m.ExportSheet));

function SongRow({ song, index, queue }: { song: Song; index: number; queue: QueueInit }) {
  const { playFrom, toggle } = usePlayerActions();
  const state = useTrackState(song.id);
  const { inList } = useCollectionState(song.id);
  const playing = state === "playing";
  return (
    <li className="song" data-on={state ? "" : undefined}>
      <span className="song-number" aria-hidden>
        {state === "loading" ? <Loader2 size={15} className="ml-auto animate-spin motion-reduce:animate-none" /> : playing ? <Pause size={14} fill="currentColor" className="ml-auto" /> : state ? <Play size={14} fill="currentColor" className="ml-auto" /> : index + 1}
      </span>
      <span className="song-art">
        <Artwork src={song.artwork_url} artist={song.artist} title={song.title} genre={song.genre} sizes="52px" />
      </span>
      <span className="min-w-0">
        <button
          type="button"
          onClick={() => (state ? toggle() : playFrom({ ...queue, mode: "cont" }, index))}
          aria-label={`${playing ? "Pause" : "Play"} ${song.title} by ${song.artist}`}
          className="song-hit block max-w-full truncate text-left text-[16px] font-medium leading-snug"
        >
          {song.title}
        </button>
        <span className="block truncate text-[14px] text-ink/75">
          {song.artist}, {song.release_date.slice(0, 4)}
        </span>
        {song.note && <span className="mt-1 block text-[14px] leading-snug text-ink/75">{song.note}</span>}
      </span>
      <button
        type="button"
        onClick={() => request("pulsar-crate-picker", song)}
        aria-label={inList ? `${song.title} is in a crate. Add to another` : `Add ${song.title} to a crate`}
        className="panel-key relative z-10"
      >
        {inList ? <Check size={18} className="text-peach" aria-hidden /> : <Plus size={18} aria-hidden />}
      </button>
    </li>
  );
}

/** A tape's own page: the tape, what it is for, and both its sides. */
export function MixtapePage({ tape, index, next }: { tape: Mixtape; index: number; next: { slug: string; title: string } }) {
  const plate = useRef<HTMLElement>(null);
  usePlate(plate);
  const actions = usePlayerActions();
  const { current, playing } = usePlayerState();
  const ours = Boolean(current && tape.songs.some((s) => s.id === current.id));
  const turning = ours && playing;
  const queue = useMemo<QueueInit>(() => ({ source: "playlist", label: tape.title, items: tape.songs, mode: "cont" }), [tape]);
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const sheet = useSheetModule();
  const home = useAtHome();

  useEffect(() => {
    const read = () => {
      const crate = getCrates().find((c) => c.name.toLowerCase() === tape.title.toLowerCase());
      const has = new Set(crate?.releases.map((r) => r.id));
      setKept(tape.songs.every((s) => has.has(s.id)));
    };
    read();
    window.addEventListener("pulsar-collection-change", read);
    return () => window.removeEventListener("pulsar-collection-change", read);
  }, [tape]);

  const keep = () => {
    if (kept) return home(() => request("pulsar-open-crate", "playlist"));
    const { added } = importCrate(tape.title, tape.songs);
    request("pulsar-toast", `${tape.title} is a crate now. ${added} songs added.`);
  };
  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) return await navigator.share({ title: `${tape.title}, a Pulsar mixtape`, url });
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* cancelled */
    }
  };
  const sides = [tape.songs.slice(0, SIDE), tape.songs.slice(SIDE)];

  return (
    <div className="min-h-screen pb-[calc(var(--page-foot)_+_72px)]">
      <section ref={plate} className="hero hero-page" aria-label={`${tape.title}, a mixtape`}>
        <div className="hero-dusk" aria-hidden />
        <div className="mx-auto flex max-w-[1180px] flex-col items-center gap-3 md:flex-row md:gap-10 lg:gap-16">
          <TapeStage slug={tape.slug} index={index} plastic={tape.plastic} playing={turning} />
          <div className="min-w-0 flex-1 text-center md:text-left">
            <h1 className="hero-title" data-long={tape.title.length > 14 || undefined}>
              {tape.title}
            </h1>
            <p className="mx-auto mt-4 max-w-[38ch] text-balance text-[17px] leading-relaxed text-cream/90 md:mx-0 md:text-[20px]">{tape.line}</p>
            <div className="mt-7 flex items-center justify-center gap-2 md:justify-start md:gap-2.5">
              <button
                type="button"
                onClick={() => (ours ? actions.toggle() : actions.playFrom(queue, 0))}
                aria-label={turning ? `Pause ${tape.title}` : `Play ${tape.title}`}
                className="play-key press-key flex h-12 items-center gap-2.5 px-5 md:px-6"
              >
                {turning ? <Pause size={18} fill="currentColor" aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />}
                <span className="key-legend text-[15px]">{turning ? "Pause" : "Play"}</span>
              </button>
              <button type="button" onClick={keep} aria-label={kept ? "In your crates. Open them" : "Keep this tape as a crate"} className="alu-key press-key flex h-12 items-center gap-2 px-4 md:px-5">
                {kept ? <Check size={17} className="text-peach" aria-hidden /> : <Plus size={17} aria-hidden />}
                <span className="key-legend text-[15px]">{kept ? "Kept" : "Keep"}</span>
              </button>
              <button type="button" onClick={() => setExporting(true)} className="alu-key press-key flex h-12 items-center px-4 md:px-5">
                <span className="key-legend text-[15px]">Export</span>
              </button>
              <button type="button" onClick={share} aria-label={copied ? "Link copied" : "Share this tape"} className="alu-key press-key flex h-12 w-12 items-center justify-center">
                {copied ? <Check size={18} className="text-aqua" aria-hidden /> : <Share2 size={18} aria-hidden />}
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-[1180px] gap-x-12 gap-y-10 px-3 pt-8 md:px-9 lg:grid-cols-2">
        {sides.map((songs, s) => (
          <section key={s} aria-labelledby={`side-${s}`}>
            <h2 id={`side-${s}`} className="font-wide px-2.5 pb-3 text-[22px] font-light tracking-[-0.03em]">
              Side {s ? "B" : "A"}
            </h2>
            <ol className="space-y-0.5">
              {songs.map((song, i) => (
                <SongRow key={song.id} song={song} index={s * SIDE + i} queue={queue} />
              ))}
            </ol>
          </section>
        ))}
      </div>

      <div className="mx-auto mt-12 flex max-w-[1180px] flex-wrap gap-x-7 gap-y-3 px-6 text-[15px] md:px-9">
        <Link href={`/mixtapes/${next.slug}`} className="panel-link inline-flex items-center gap-1.5">
          Next tape: {next.title} <ArrowRight size={15} aria-hidden />
        </Link>
        <Link href="/mixtapes" className="panel-link">All mixtapes</Link>
      </div>

      {sheet && (
        <sheet.ResponsivePanel open={exporting} onClose={() => setExporting(false)} label={`Export ${tape.title}`} width="min(440px, 40vw)" height="min(88dvh, 720px)">
          <div className="panel-head">
            <h2 className="panel-title">Export</h2>
            <button type="button" onClick={() => setExporting(false)} aria-label="Close" className="panel-key">
              <X size={20} aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6">
            {exporting && <ExportSheet crateName={tape.title} records={tape.songs} onStarted={() => setExporting(false)} />}
          </div>
        </sheet.ResponsivePanel>
      )}
    </div>
  );
}
