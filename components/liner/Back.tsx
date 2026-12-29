"use client";

import { Play } from "lucide-react";
import Link from "next/link";
import { namedRecord } from "@/lib/clips/feed";
import type { LinerEvent, LinerNotes as Notes } from "@/lib/liner/types";
import { songTitle } from "@/lib/lookup/songs";
import { releaseHref } from "@/lib/release-id";
import type { Release } from "@/lib/types";
import { Artwork } from "../Artwork";
import { usePlayerActions } from "../player/PlayerProvider";
import "./liner.css";

const PLAIN = {
  off: "Nobody is writing sleeves here at the moment, so this one has only what is certain on it.",
  busy: "That’s a lot of sleeves for one hour. This one has only what is certain on it until later.",
  bare: "It was looked at properly, and nothing more could be said for certain.",
  failed: "The rest didn’t get written. The connection or the writer gave up half way.",
} as const;

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`;
/** "its cover, its track list and" its article, which is a link and so not a string. */
const listed = (xs: string[], more: boolean) => (more ? xs.join(", ") + (xs.length ? " and " : "") : xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export interface BackProps {
  ref?: React.Ref<HTMLElement>;
  release: Release;
  notes: Notes;
  /** How the asking ended, for a plain one. */
  how?: Extract<LinerEvent, { t: "end" }>["how"] | null;
  onOpen?: (r: Release) => void;
  onAgain?: () => void;
}

/** The back of a sleeve, printed: the page somebody wrote, or the plain one with only what is certain. */
export function Back({ ref, release, notes, how, onOpen, onAgain }: BackProps) {
  const { play } = usePlayerActions();
  const { plain, article } = notes;
  const year = release.release_date.startsWith("1900") ? "" : release.release_date.slice(0, 4);
  const song = (title: string) => play({ ...namedRecord(release.artist, title, year), artwork_url: release.artwork_url, genre: release.genre, mood: release.mood });
  return (
    <article ref={ref} tabIndex={-1} className="liner-back" aria-label={`Liner notes for ${release.title}`}>
      <span className="liner-spine" aria-hidden>
        <span>
          <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="90px" />
        </span>
      </span>
      <span className="liner-ring" aria-hidden />
      <header>
        <h3>{release.title}</h3>
        <p>{[release.artist, year, release.label].filter(Boolean).join(", ")}</p>
      </header>
      <div className="liner-cols">
        <div className="liner-text">
          {notes.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {plain?.quote && article && (
            <blockquote cite={article.url}>
              <p>{plain.quote}</p>
              <cite>
                From <Source article={article}>Wikipedia</Source>,{" "}
                <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="license noopener noreferrer">
                  CC BY-SA
                </a>
              </cite>
            </blockquote>
          )}
          {plain && plain.songs.length > 0 && (
            <ol className="liner-songs" aria-label="Its songs">
              {plain.songs.map((t, i) => (
                <li key={`${i}${t.title}`}>
                  <button type="button" className="liner-song" aria-label={`Play ${t.title}`} onClick={() => song(t.title)}>
                    <i aria-hidden>{i + 1}</i>
                    <span>{t.title}</span>
                    {t.ms > 0 && <time>{clock(t.ms)}</time>}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
        {(notes.listen.length > 0 || notes.next.length > 0) && (
          <div className="liner-side">
            {notes.listen.length > 0 && (
              <section>
                <h4>Listen for</h4>
                <ul>
                  {notes.listen.map((l) => (
                    <li key={l.song}>
                      <button type="button" className="liner-song" aria-label={`Play ${songTitle(l.song)}. ${l.line}`} onClick={() => song(l.song)}>
                        <Play size={13} fill="currentColor" strokeWidth={0} aria-hidden />
                        <span>
                          {/* The shop's title is what gets played; its guest lists and "[2019 Mix]" aren't for printing. */}
                          <b>{songTitle(l.song)}</b>
                          {l.line}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {notes.next.length > 0 && (
              <section>
                <h4>File next to</h4>
                <ul>
                  {notes.next.map(({ release: r, why }) => {
                    const inside = (
                      <>
                        <span className="liner-thumb">
                          <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="56px" />
                        </span>
                        <span>
                          <b>{r.title}</b>
                          <span className="liner-by">{r.artist}</span>
                          {why}
                        </span>
                      </>
                    );
                    return (
                      <li key={r.id}>
                        {onOpen ? (
                          <button type="button" className="liner-next" onClick={() => onOpen(r)}>
                            {inside}
                          </button>
                        ) : (
                          <Link href={releaseHref(r)} prefetch={false} className="liner-next">
                            {inside}
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
      <footer>
        {plain ? (
          <>
            {how && how !== "done" && how !== "unknown" ? PLAIN[how] : null}
            {onAgain && (how === "failed" || how === "busy") && (
              <button type="button" onClick={onAgain} className="liner-again">
                Try again
              </button>
            )}
          </>
        ) : (
          <>
            Written by {notes.by}
            {notes.from.length || article ? ` from ${listed(notes.from, Boolean(article))}` : ""}
            {article && <Source article={article}>its Wikipedia article</Source>}, then read over line by line.{notes.knows === "record" ? "" : " It hadn’t heard this one."} It can still be wrong.
          </>
        )}
      </footer>
    </article>
  );
}

const Source = ({ article, children }: { article: { title: string; url: string }; children: string }) => (
  <a href={article.url} target="_blank" rel="noopener noreferrer" aria-label={`${children}: ${article.title}`}>
    {children}
  </a>
);
