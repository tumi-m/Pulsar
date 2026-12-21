"use client";

import { useEffect, useState } from "react";
import { X, Mic2 } from "lucide-react";

export interface LyricsSubject {
  artist: string;
  title: string;
}

/**
 * A song's lyrics, as a view inside the album sheet (docs/redesign.md §4.6).
 *
 * It used to be its own full-height overlay in its own portal, with its own
 * scroll lock, Back entry and focus trap, sliding up over the sheet on a
 * spring of its own. It is now pushed onto the sheet's PanelViews: the sheet
 * owns the overlay wiring, Back and Escape pop this view before they close
 * the sheet, and the push is the panels' one motion (x ±24 and opacity,
 * opacity alone under reduced motion). So there is nothing here that moves.
 *
 * Fetches keyless lyrics for the song and sets them in calm, readable type.
 */
export function LyricsPanel({
  subject,
  onBack,
  onClose,
}: {
  subject: LyricsSubject;
  /** Back to the album. */
  onBack: () => void;
  /** Close the whole sheet. */
  onClose: () => void;
}) {
  // Bumped by "Try again" to re-run the lookup after a failure.
  const [attempt, setAttempt] = useState(0);
  // The answer, tagged with the request it answers: until the current
  // request's answer arrives, the view is loading. (So nothing is set
  // synchronously when the subject changes or a retry starts.)
  const request = `${subject.artist}\u0000${subject.title}\u0000${attempt}`;
  const [answer, setAnswer] = useState<{ request: string; state: "done" | "none" | "error"; lyrics: string | null } | null>(
    null
  );
  const state = answer?.request === request ? answer.state : "loading";
  const lyrics = answer?.request === request ? answer.lyrics : null;

  useEffect(() => {
    let cancelled = false;
    const settle = (state: "done" | "none" | "error", lyrics: string | null = null) => {
      if (!cancelled) setAnswer({ request, state, lyrics });
    };
    (async () => {
      try {
        const res = await fetch(
          `/api/lyrics?artist=${encodeURIComponent(subject.artist)}&title=${encodeURIComponent(subject.title)}`
        );
        const data = await res.json();
        // A failed lookup is not "this song has no lyrics" — say which it is.
        if (!res.ok || data.error) settle("error");
        else if (typeof data.lyrics === "string" && data.lyrics.trim()) settle("done", data.lyrics.trim());
        else settle("none");
      } catch {
        settle("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [request, subject.artist, subject.title]);

  return (
    <section
      aria-label={`Lyrics — ${subject.artist}, ${subject.title}`}
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* The view's title bar. On a phone it is also the sheet's drag handle. */}
      <div
        data-sheet-drag=""
        className="relative flex flex-shrink-0 touch-none items-center gap-3 border-b border-white/10 px-4 py-3 lg:touch-auto"
      >
        <span
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{ background: "radial-gradient(80% 100% at 0% 0%, rgba(78,134,199,0.22), transparent 60%)" }}
        />
        <button
          onClick={onBack}
          aria-label="Back"
          className="press-key relative flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-white/20 text-ink/75 transition-colors duration-fast hover:border-white/50 hover:text-ink"
        >
          <span className="text-lg leading-none">‹</span>
        </button>
        <div className="relative min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.3em] text-tps/80">
            <Mic2 size={11} /> Lyrics
          </p>
          <h3 className="truncate text-base font-bold uppercase tracking-tight text-ink">{subject.title}</h3>
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          className="press-key relative flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-ink/50 transition-colors duration-fast hover:bg-white/10 hover:text-ink"
        >
          <X size={16} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-6">
        {state === "loading" && (
          <div className="flex h-full flex-col items-center justify-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-tps motion-safe:animate-ping" />
            <p className="text-[11px] uppercase tracking-widest text-ink/40">Finding lyrics…</p>
          </div>
        )}
        {state === "none" && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <Mic2 size={26} className="text-ink/20" />
            <p className="text-[12px] uppercase tracking-widest text-ink/40">No lyrics found</p>
            <p className="max-w-[240px] text-[11px] text-ink/30">Lyrics aren&rsquo;t documented for this track yet.</p>
          </div>
        )}
        {state === "error" && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <Mic2 size={26} className="text-ink/20" />
            <p className="text-[12px] uppercase tracking-widest text-ink/50">Lyrics unavailable right now</p>
            <p className="max-w-[240px] text-[11px] text-ink/40">
              The lyrics service didn&rsquo;t answer. That says nothing about this track.
            </p>
            <button
              onClick={() => setAttempt((n) => n + 1)}
              className="press-key min-h-9 rounded-[10px] border border-chrome-700/70 bg-deck-600 px-4 text-[11px] font-bold uppercase tracking-[0.16em] text-ink shadow-key"
            >
              Try again
            </button>
          </div>
        )}
        {state === "done" && lyrics && (
          <pre className="album-fade-in mx-auto max-w-prose whitespace-pre-wrap text-center font-sans text-[15px] leading-[1.9] text-ink/85">
            {lyrics}
          </pre>
        )}
      </div>
      {state === "done" && (
        <p className="flex-shrink-0 border-t border-white/10 py-2 text-center text-[9px] uppercase tracking-[0.2em] text-ink/25">
          Lyrics via lyrics.ovh
        </p>
      )}
    </section>
  );
}
