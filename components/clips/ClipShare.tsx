"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Film, Share, X } from "lucide-react";
import { usePlayerActions, usePlayerState } from "@/components/player/PlayerProvider";
import type { ClipTake } from "@/lib/clipRecorder";
import type { Clip } from "@/lib/clips/feed";
import { linesOf, openingOf } from "@/lib/clips/lines";
import { useSheetModule } from "@/lib/useSheetModule";

const SECONDS = 10;
const W = 720;
const H = 1280;

/**
 * One frame of the video: the middle of the live canvas, with the words set on
 * it. Drawn straight after the scene renders, while the canvas still has it.
 */
function compose(ctx: CanvasRenderingContext2D, from: HTMLCanvasElement, clip: Clip, lines: string[], t: number, family: string) {
  const s = Math.max(W / from.width, H / from.height);
  const w = from.width * s;
  const h = from.height * s;
  ctx.drawImage(from, (W - w) / 2, (H - h) / 2, w, h);
  const type = (size: number, weight: number, stretch = 118) => {
    ctx.font = `${weight} ${size}px ${family}`;
    // Where the browser knows how: the same wide face as the page.
    if ("fontStretch" in ctx) (ctx as { fontStretch: string }).fontStretch = stretch > 110 ? "expanded" : "normal";
  };
  const fit = (text: string, size: number, weight: number, max: number) => {
    let k = size;
    for (; k > 24; k -= 2) {
      type(k, weight);
      if (ctx.measureText(text).width <= max) break;
    }
    return k;
  };
  ctx.fillStyle = "#fbeede";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const x = 56;
  const secret = clip.kind === "guess";
  const line = lines.length ? lines[Math.min(lines.length - 1, Math.floor(t / (SECONDS / lines.length)))] : "";
  if (line && !secret) {
    ctx.globalAlpha = 0.95;
    const words = line.split(" ");
    type(44, 330);
    let row = "";
    const rows: string[] = [];
    for (const word of words) {
      if (ctx.measureText(`${row} ${word}`).width > W - x * 2) {
        rows.push(row);
        row = word;
      } else row = row ? `${row} ${word}` : word;
    }
    rows.push(row);
    rows.forEach((r, i) => ctx.fillText(r, x, 930 + i * 54));
    ctx.globalAlpha = 1;
  }
  const title = secret ? "What’s playing?" : clip.release.title;
  fit(title, 58, 330, W - x * 2);
  ctx.fillText(title, x, 1130);
  type(30, 420, 100);
  ctx.globalAlpha = 0.82;
  ctx.fillText(secret ? "Name it by ear" : clip.kind === "flip" ? `${clip.release.artist}, from ${clip.source.title}` : clip.release.artist, x, 1176, W - x * 2);
  ctx.globalAlpha = 1;
  type(28, 420);
  ctx.fillText("Pulsar", x, 86);
}

export function ClipShare({ open, onClose, clip, watch }: { open: boolean; onClose(): void; clip: Clip; watch: ((fn: ((c: HTMLCanvasElement) => void) | null) => void) | null }) {
  const sheet = useSheetModule();
  const { getAnalyser, ensureGraph } = usePlayerActions();
  const player = usePlayerState();
  const now = useRef(player);
  useEffect(() => {
    now.current = player;
  });
  const [copied, setCopied] = useState(false);
  const [head, setHead] = useState<string | null>(null);
  const [part, setPart] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [take, setTake] = useState<ClipTake | null>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      job.current?.abort();
    },
    []
  );
  const link = () => `${window.location.origin}/clips?c=${encodeURIComponent(clip.key)}`;
  const name = clip.kind === "guess" ? "Can you name this record?" : `${clip.release.title} by ${clip.release.artist}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setNote("Copying was blocked. The address bar has the page’s link.");
    }
  };

  const film = async () => {
    if (!watch || job.current) return;
    const ctl = (job.current = new AbortController());
    setTake(null);
    setNote(null);
    setHead("Getting ready…");
    ensureGraph();
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { alpha: false })!;
    // One whole sentence: a story cut off by the end of the video is no story.
    const lines = linesOf(openingOf(clip.kind === "flip" ? clip.note : clip.release.curator_note));
    const family = getComputedStyle(document.body).fontFamily;
    const from = performance.now();
    watch((c) => compose(ctx, c, clip, lines, (performance.now() - from) / 1000, family));
    try {
      const rec = await import("@/lib/clipRecorder");
      const got = await rec.takeClip({
        canvas,
        analyser: getAnalyser(),
        title: clip.kind === "guess" ? "name this record" : clip.release.title,
        seconds: SECONDS,
        signal: ctl.signal,
        preview: () => ({ hasAudio: now.current.hasAudio, loading: now.current.loading, playing: now.current.playing }),
        onProgress: (p) => {
          setHead(p.head);
          setPart(p.fraction);
          setNote(p.note);
        },
      });
      setTake(got);
      setNote(got.note);
      setHead(null);
    } catch (e) {
      if (!ctl.signal.aborted) {
        setHead(null);
        setNote(e instanceof Error && "code" in e && e.code === "unsupported" ? "This browser can’t save video. The link still works." : "The video didn’t come out. Try it again.");
      }
    } finally {
      watch(null);
      job.current = null;
    }
  };

  const keep = async () => {
    if (!take) return;
    const rec = await import("@/lib/clipRecorder");
    await rec.saveClipFile(take.file, take.canShare).catch(() => rec.downloadClipFile(take.file));
  };

  if (!sheet) return null;
  const { ResponsivePanel } = sheet;
  return (
    <ResponsivePanel open={open} onClose={onClose} label="Share this clip" width="min(400px, 40vw)" height="auto">
      <div className="panel-head">
        <h2 className="panel-title">Share</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>
      <div className="flex flex-col gap-2.5 px-5 pb-6">
        <button type="button" className="deck-key is-card press-key flex min-h-16 items-center gap-4 px-5 text-left text-[16px]" onClick={copy}>
          {copied ? <Check size={20} className="text-aqua" aria-hidden /> : <Copy size={20} strokeWidth={1.8} aria-hidden />}
          <span aria-live="polite">{copied ? "Link copied" : "Copy the link"}</span>
        </button>
        {typeof navigator !== "undefined" && "share" in navigator && (
          <button
            type="button"
            className="deck-key is-card press-key flex min-h-16 items-center gap-4 px-5 text-left text-[16px]"
            onClick={() => void navigator.share({ title: "Pulsar", text: name, url: link() }).catch(() => {})}
          >
            <Share size={20} strokeWidth={1.8} aria-hidden />
            Send it to someone
          </button>
        )}
        {watch &&
          (take ? (
            <button type="button" className="play-key press-key flex min-h-14 items-center justify-center gap-3 px-5 text-[16px]" onClick={() => void keep()}>
              <Film size={20} strokeWidth={1.8} aria-hidden />
              {take.canShare ? "Send the video" : "Download the video"}
            </button>
          ) : (
            <button type="button" className="deck-key is-card press-key relative flex min-h-16 items-center gap-4 overflow-hidden px-5 text-left text-[16px]" onClick={() => void film()} aria-disabled={head ? true : undefined}>
              <i className="clip-film" style={{ transform: `scaleX(${head ? part : 0})` }} aria-hidden />
              <Film size={20} strokeWidth={1.8} className="relative" aria-hidden />
              <span className="relative">{head ?? `Save a ${SECONDS}-second video`}</span>
            </button>
          ))}
        {note && (
          <p role="status" className="px-1 pt-1 text-[14px] leading-relaxed text-ink/75">
            {note}
          </p>
        )}
      </div>
    </ResponsivePanel>
  );
}
