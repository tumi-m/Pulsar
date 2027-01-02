"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, Play, Plus, X } from "lucide-react";
import { Artwork } from "../Artwork";
import { PLATFORMS } from "../platforms";
import { usePlayerActions } from "../player/PlayerProvider";
import { useTrackState } from "@/lib/playerStore";
import { importCrate } from "@/lib/collection";
import { listeningWith, SERVICES, serviceLabel, setConnect, useConnect, type ServiceId } from "@/lib/connect/store";
import type { Readiness, ServicePlaylist } from "@/lib/connect";
import { onRequest, request } from "@/lib/events";
import { useSheetModule } from "@/lib/useSheetModule";
import type { Release } from "@/lib/types";
import type { QueueInit } from "@/lib/queue";

const services = () => import("@/lib/connect");

/** What each service asks of the listener, before they tap. */
const TERMS: Record<ServiceId, string> = {
  spotify: "Needs Spotify Premium",
  apple_music: "Needs an Apple Music subscription",
  youtube_music: "Free. The video plays in a corner of the page",
};
/** Where whoever runs this Pulsar gets what a service is missing. */
const SETUP: Record<ServiceId, { url: string; label: string; also?: string }> = {
  spotify: { url: "https://developer.spotify.com/dashboard", label: "the Spotify dashboard", also: "Tick “Web Playback SDK” there too." },
  apple_music: { url: "https://developer.apple.com/account/resources/authkeys/list", label: "your Apple Developer account" },
  youtube_music: { url: "https://console.cloud.google.com/apis/credentials", label: "Google Cloud", also: "Turn on YouTube Data API v3." },
};

type Wanted = { play?: Release; at?: number };
type Load<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "failed"; message: string; signIn: boolean };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** "Listen with": connect a streaming service, hear whole songs, bring playlists over. */
export function ServicesPanel() {
  const sheet = useSheetModule();
  const { service, status, problem } = useConnect();
  const { playAt, play } = usePlayerActions();
  const [open, setOpen] = useState(false);
  /** What the listener was trying to hear when this opened. */
  const [wanted, setWanted] = useState<Wanted | null>(null);
  const [ready, setReady] = useState<Record<ServiceId, Readiness> | null>(null);
  /** Which services are set up couldn't be looked up; and how often it has been tried. */
  const [lost, setLost] = useState(false);
  const [tries, setTries] = useState(0);
  const [view, setView] = useState<ServicePlaylist | null>(null);

  useEffect(() => {
    const offOpen = onRequest("pulsar-open-services", (w) => {
      setWanted(w?.play ? w : null);
      setView(null);
      setOpen(true);
    });
    // Back from a consent screen.
    const offDone = onRequest("pulsar-service-connected", (id) => {
      setConnect({ service: id as ServiceId, status: "on", problem: null });
      setOpen(true);
    });
    return () => {
      offOpen();
      offDone();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void services()
      .then((m) => m.readiness())
      .then((r) => live && (setReady(r), setLost(false)))
      .catch(() => live && setLost(true));
    return () => {
      live = false;
    };
  }, [open, tries]);

  if (!sheet) return null;
  const { ResponsivePanel, PanelViews } = sheet;
  const close = () => setOpen(false);

  const pick = async (id: ServiceId) => {
    const m = await services();
    await m.connect(id);
    // Only the services that connect without leaving the page get here connected,
    // and when it came to nothing the panel is where it says why.
    if (wanted?.play && listeningWith() === id) {
      close();
      if (!wanted.at || !playAt(wanted.play, wanted.at)) play(wanted.play);
    }
  };

  return (
    <ResponsivePanel open={open} onClose={close} label="Listen with" width="min(480px, 50vw)" height="84dvh" stack>
      <PanelViews viewKey={view?.id ?? "services"} dir={view ? 1 : -1} onBack={view ? () => setView(null) : undefined}>
        {view && service ? (
          <PlaylistView service={service} playlist={view} onBack={() => setView(null)} onClose={close} />
        ) : (
          <section className="flex min-h-0 flex-1 flex-col">
            <div data-sheet-drag="" className="panel-head touch-none lg:touch-auto">
              <h2 className="panel-title">Listen with</h2>
              <button type="button" onClick={close} aria-label="Close" className="panel-key">
                <X size={18} aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 pt-4">
              <p className="text-[16px] leading-relaxed text-ink/85">
                {service && status === "on"
                  ? `Songs play in full from ${serviceLabel(service)}.`
                  : wanted?.play && wanted.at
                    ? `Connect a service to hear “${wanted.play.title}” from ${clock(wanted.at)}.`
                    : "You’re hearing 30-second previews. Connect a service you use to hear whole songs."}
              </p>
              {problem && (
                <p role="alert" className="mt-3 rounded-2xl bg-butter/15 px-3 py-2.5 text-[15px] leading-snug text-butter">
                  {problem}
                </p>
              )}

              {lost && !ready && (
                <div role="alert" className="mt-4 flex items-center gap-3 text-[15px] leading-snug text-ink/85">
                  <p className="min-w-0 flex-1">Couldn’t look up which services are set up here.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setLost(false);
                      setTries((n) => n + 1);
                    }}
                    className="deck-key press-key h-11 flex-shrink-0 px-4 text-[14px] font-medium"
                  >
                    Try again
                  </button>
                </div>
              )}

              <ul className="mt-5 grid gap-2">
                {SERVICES.map((s) => {
                  const Icon = PLATFORMS.find((p) => p.key === s.id)!.Icon;
                  const color = PLATFORMS.find((p) => p.key === s.id)!.color;
                  const on = service === s.id && status === "on";
                  const busy = service === s.id && status === "connecting";
                  const missing = ready && !ready[s.id].ok;
                  return (
                    <li key={s.id} className={`service-row ${on ? "is-on" : ""}`}>
                      <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[18px] bg-black/40" style={{ color }}>
                        <Icon />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[17px] font-medium leading-tight">{s.label}</span>
                        <span className="mt-0.5 block text-[14px] leading-snug text-ink/75">
                          {missing ? "Not set up on this Pulsar yet" : on ? "Connected" : TERMS[s.id]}
                        </span>
                      </span>
                      {!missing && (
                        <button
                          type="button"
                          onClick={() => (on ? void services().then((m) => m.disconnect()) : void pick(s.id))}
                          aria-disabled={busy || !ready}
                          className={`${on ? "deck-key" : "play-key"} press-key flex h-11 flex-shrink-0 items-center gap-2 px-4 aria-disabled:opacity-60`}
                        >
                          {busy && <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden />}
                          <span className="key-legend">{on ? "Disconnect" : busy ? "Connecting" : "Connect"}</span>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>

              {ready && SERVICES.some((s) => !ready[s.id].ok) && (
                <details className="mt-3">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[14px] font-medium text-ink/80 hover:text-ink">
                    Is this your Pulsar? See what to set up
                    <ChevronDown size={15} aria-hidden className="transition-transform duration-fast [details[open]_&]:rotate-180" />
                  </summary>
                  <ul className="grid auto-rows-max grid-cols-1 gap-3 pb-2 text-[14px] leading-relaxed text-ink/80">
                    {SERVICES.map((s) => {
                      const r = ready[s.id];
                      if (r.ok) return null;
                      return (
                        <li key={s.id}>
                          <span className="font-medium text-ink">{s.label}:</span> set{" "}
                          {r.missing.map((m, i) => (
                            <span key={m}>
                              {i > 0 && (i === r.missing.length - 1 ? " and " : ", ")}
                              <code className="rounded bg-black/40 px-1.5 py-0.5 text-[13px]">{m}</code>
                            </span>
                          ))}
                          , from{" "}
                          <a href={SETUP[s.id].url} target="_blank" rel="noopener noreferrer" className="panel-link">
                            {SETUP[s.id].label}
                          </a>
                          . {SETUP[s.id].also}
                        </li>
                      );
                    })}
                    <li>Then deploy again: new settings only reach new deployments.</li>
                  </ul>
                </details>
              )}

              {service && status === "on" && <Playlists key={service} service={service} onOpen={setView} />}
            </div>
          </section>
        )}
      </PanelViews>
    </ResponsivePanel>
  );
}

/** Load something from a service, with the reason in words when it won't. */
function useService<T>(get: () => Promise<T>): [Load<T>, () => void] {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    get().then(
      (data) => live && setLoad({ state: "ready", data }),
      async (e) => {
        const why = await services().then((m) => m.explain(e)).catch(() => ({ message: "That didn’t load.", signIn: false }));
        if (live) setLoad({ state: "failed", ...why });
      }
    );
    return () => {
      live = false;
    };
  }, [get, n]);
  return [load, () => (setLoad({ state: "loading" }), setN((x) => x + 1))];
}

function Failed({ service, load, retry }: { service: ServiceId; load: { message: string; signIn: boolean }; retry: () => void }) {
  return (
    <div className="mt-3">
      <p className="text-[15px] leading-relaxed text-ink/85">{load.message}</p>
      <button
        type="button"
        onClick={() =>
          load.signIn
            ? void services().then((m) => (service === "youtube_music" ? m.signInToGoogle() : m.connect(service)))
            : retry()
        }
        className="deck-key press-key mt-3 h-11 px-4 text-[14px] font-medium"
      >
        {load.signIn ? (service === "youtube_music" ? "Sign in with Google" : `Connect ${serviceLabel(service)}`) : "Try again"}
      </button>
    </div>
  );
}

function Playlists({ service, onOpen }: { service: ServiceId; onOpen: (p: ServicePlaylist) => void }) {
  const get = useCallback(() => services().then((m) => m.playlistsOf(service)), [service]);
  const [load, retry] = useService(get);
  return (
    <div className="mt-8">
      <h3 className="font-wide text-[20px] font-light tracking-[-0.035em]">Your playlists</h3>
      {load.state === "loading" ? (
        <Waiting rows={4} />
      ) : load.state === "failed" ? (
        <Failed service={service} load={load} retry={retry} />
      ) : load.data.length === 0 ? (
        <p className="mt-2 text-[15px] text-ink/75">There are no playlists on this account yet.</p>
      ) : (
        <ul className="-mx-2 mt-2">
          {load.data.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onOpen(p)} className="press-surface flex w-full items-center gap-3.5 rounded-2xl p-2 text-left hover:bg-white/[0.05]">
                <span className="relative h-[52px] w-[52px] flex-shrink-0 overflow-hidden rounded-[10px] bg-black/40">
                  <Artwork src={p.artwork ?? ""} artist={serviceLabel(service)} title={p.name} sizes="52px" lookup={false} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-medium">{p.name}</span>
                  {p.count !== null && (
                    <span className="block text-[14px] text-ink/70">
                      {p.count} {p.count === 1 ? "song" : "songs"}
                    </span>
                  )}
                </span>
                <ChevronRight size={18} className="flex-shrink-0 text-ink/45" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PlaylistView({
  service,
  playlist,
  onBack,
  onClose,
}: {
  service: ServiceId;
  playlist: ServicePlaylist;
  onBack: () => void;
  onClose: () => void;
}) {
  const get = useCallback(() => services().then((m) => m.playlistSongs(service, playlist.id)), [service, playlist.id]);
  const [load, retry] = useService(get);
  const { playFrom } = usePlayerActions();
  const songs = load.state === "ready" ? load.data : [];
  const queue: QueueInit = { source: "crate", label: playlist.name, items: songs, mode: "cont" };
  return (
    <section aria-label={playlist.name} className="flex min-h-0 flex-1 flex-col">
      <div data-sheet-drag="" className="panel-head touch-none lg:touch-auto">
        <button type="button" onClick={onBack} aria-label="Back to Listen with" className="panel-key">
          <ChevronLeft size={20} aria-hidden />
        </button>
        <h2 className="panel-title">{playlist.name}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={18} aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 pt-4">
        {load.state === "loading" ? (
          <Waiting rows={7} />
        ) : load.state === "failed" ? (
          <Failed service={service} load={load} retry={retry} />
        ) : songs.length === 0 ? (
          <p className="text-[15px] leading-relaxed text-ink/80">
            {service === "spotify"
              ? "Nothing to show. Spotify only shares the songs of playlists you made or edit together."
              : "This playlist has no songs."}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => playFrom(queue, 0)} className="play-key press-key flex h-11 items-center gap-2 px-5">
                <Play size={16} fill="currentColor" aria-hidden />
                <span className="key-legend">Play all</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const { added } = importCrate(playlist.name, songs);
                  if (added !== null) request("pulsar-toast", added ? `${playlist.name} is a crate now. ${added} ${added === 1 ? "song" : "songs"} added.` : `${playlist.name} is already a crate, and up to date.`);
                }}
                className="deck-key press-key flex h-11 items-center gap-2 px-4"
              >
                <Plus size={16} aria-hidden />
                <span className="key-legend">Keep as a crate</span>
              </button>
            </div>
            {(playlist.count ?? 0) > songs.length && songs.length >= 500 && (
              <p className="mt-3 text-[14px] text-ink/75">
                The first {songs.length} of {playlist.count} songs.
              </p>
            )}
            <ol className="-mx-2 mt-4">
              {songs.map((r, i) => (
                <Song key={`${r.id}-${i}`} release={r} onPlay={() => playFrom(queue, i)} />
              ))}
            </ol>
          </>
        )}
      </div>
    </section>
  );
}

function Song({ release, onPlay }: { release: Release; onPlay: () => void }) {
  const state = useTrackState(release.id);
  return (
    <li>
      <button type="button" onClick={onPlay} aria-label={`Play ${release.title} by ${release.artist}`} className="press-surface flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-white/[0.05]">
        <span className="relative h-11 w-11 flex-shrink-0 overflow-hidden rounded-[5px] bg-black/40">
          <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="44px" />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[15px] font-medium ${state ? "text-peach" : ""}`}>{release.title}</span>
          <span className="block truncate text-[14px] text-ink/70">{release.artist}</span>
        </span>
      </button>
    </li>
  );
}

function Waiting({ rows }: { rows: number }) {
  return (
    <ul className="mt-2 grid auto-rows-max grid-cols-1 gap-1" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3.5 py-2">
          <span className="h-[52px] w-[52px] rounded-[10px] bg-white/[0.07]" />
          <span className="h-3.5 rounded bg-white/[0.07]" style={{ width: `${58 - ((i * 13) % 26)}%` }} />
        </li>
      ))}
    </ul>
  );
}
