"use client";

import { useRef, useState, type ReactNode } from "react";
import { ArrowUpDown, Box, Check, ChevronLeft, Clapperboard, Heart, Pause, Pencil, Play, Plus, Share2, Sparkles, Trash2, Upload, X } from "lucide-react";
import type { Release } from "@/lib/types";
import {
  createCrate,
  deleteCrate,
  removeFavorite,
  removeFromCrate,
  renameCrate,
  toggleFavorite,
  togglePlaylist,
  type Crate,
} from "@/lib/collection";
import { request } from "@/lib/events";
import { useTrackState } from "@/lib/playerStore";
import { useSheetModule } from "@/lib/useSheetModule";
import { PanelLink } from "@/components/ui/PanelLink";
import { usePlayerActions, type QueueInit } from "./player/PlayerProvider";
import { Artwork } from "./Artwork";
import { Arrange } from "./crate/Arrange";
import { CrateFlip } from "./crate/CrateFlip";
import { Segmented } from "./Segmented";
import { preloadCrateVideo } from "./CrateVideoFrame";

export type CrateTab = "playlist" | "favorites";

interface CratePanelProps {
  /** Which half is showing; null = closed. */
  tab: CrateTab | null;
  onTab: (t: CrateTab) => void;
  onClose: () => void;
  onOpen: (r: Release) => void;
  crates: Crate[];
  crateId: string;
  onCrate: (id: string) => void;
  favorites: Release[];
  /** The records on show: the crate's, or the favorites. */
  items: Release[];
  name: string;
  exporting: boolean;
  onExport: () => void;
  onExportDone: () => void;
  onVideo: () => void;
  onShare: (r: Release) => void;
  /** Records offered in an empty crate. */
  suggestions: readonly Release[];
  /** The export view, pushed over the list. */
  exportSheet: ReactNode;
  /** The video maker, drawn over the panel. */
  children?: ReactNode;
}

const iconKey =
  "press-key flex h-11 w-10 flex-shrink-0 items-center justify-center rounded-2xl text-ink/70 transition-colors duration-instant hover:text-ink";

/** One record: the sleeve plays it (in crate order), the text opens it. */
function CrateRow({
  release,
  queue,
  index,
  fav,
  onOpen,
  onShare,
  onRemove,
  removeLabel,
}: {
  release: Release;
  queue: QueueInit;
  index: number;
  fav: boolean;
  onOpen: () => void;
  onShare: () => void;
  onRemove: () => void;
  removeLabel: string;
}) {
  const actions = usePlayerActions();
  const track = useTrackState(release.id);
  const playing = track === "playing";
  return (
    <li className={`flex items-center gap-3 rounded-[20px] py-1.5 pl-1.5 pr-1 ${track ? "bg-white/[0.07]" : ""}`}>
      <button
        type="button"
        onClick={() => (track ? actions.toggle() : actions.playFrom(queue, index))}
        aria-label={playing ? `Pause ${release.title}` : `Play ${release.title}`}
        className="press-key group relative h-14 w-14 flex-shrink-0 overflow-hidden rounded-[3px]"
      >
        <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="56px" />
        <span
          className={`absolute inset-0 flex items-center justify-center bg-deck/55 text-ink transition-opacity duration-fast ${
            track ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          }`}
          aria-hidden
        >
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </span>
      </button>
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 py-1.5 text-left">
        <span className={`block truncate text-[15px] font-medium leading-snug ${track ? "text-peach" : "text-ink"}`}>
          {release.title}
        </span>
        <span className="block truncate text-[13px] text-ink/70">{release.artist}</span>
      </button>
      <span className="flex flex-shrink-0">
        <button
          type="button"
          onClick={() => toggleFavorite(release)}
          aria-label={fav ? `Remove ${release.title} from favorites` : `Favorite ${release.title}`}
          aria-pressed={fav}
          className={iconKey}
        >
          <Heart size={17} className={fav ? "fill-rose text-rose" : ""} aria-hidden />
        </button>
        <button type="button" onClick={onShare} aria-label={`Share ${release.title}`} className={`${iconKey} hidden sm:flex`}>
          <Share2 size={16} aria-hidden />
        </button>
        <button type="button" onClick={onRemove} aria-label={removeLabel} className={iconKey}>
          <X size={18} aria-hidden />
        </button>
      </span>
    </li>
  );
}

/** Nothing here yet: say how it fills, and offer a few records to start with. */
function EmptyCrate({ tab, suggestions }: { tab: CrateTab; suggestions: readonly Release[] }) {
  const favorites = tab === "favorites";
  return (
    <div className="px-5 pb-8 pt-6">
      <h3 className="font-wide text-[22px] font-light leading-tight">
        {favorites ? "No favorites yet" : "This crate is empty"}
      </h3>
      <p className="mt-2 max-w-[44ch] text-[15px] leading-relaxed text-ink/75">
        {favorites
          ? "Favorite a record and it stays here. Your favorites also shape what the Selector and Shuffle pick."
          : "Fill it from any record, then play it in order or export it to your music service."}
      </p>
      {suggestions.length > 0 && (
        <>
          <p className="eyebrow mb-1 mt-7 text-ink/75">Start with one of these</p>
          <ul className="divide-y divide-white/[0.08]">
            {suggestions.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2.5">
                <span className="relative h-14 w-14 flex-shrink-0 overflow-hidden rounded-[3px]">
                  <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="56px" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium leading-snug">{r.title}</span>
                  <span className="block truncate text-[13px] text-ink/70">{r.artist}</span>
                </span>
                <button
                  type="button"
                  onClick={() => (favorites ? toggleFavorite(r) : togglePlaylist(r))}
                  aria-label={favorites ? `Favorite ${r.title}` : `Add ${r.title} to the crate`}
                  className="deck-key press-key flex h-10 flex-shrink-0 items-center gap-1.5 px-3.5 text-[13px] font-medium"
                >
                  {favorites ? <Heart size={15} aria-hidden /> : <Plus size={16} aria-hidden />}
                  Add
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * Your crates and your favorites: the shared panel, on the right from lg and a
 * sheet on a phone. Records are a running order, not a shelf, so they are a
 * list: the sleeve plays from there on, in order, and every action is visible
 * without hover. Export pushes over the list; the video maker is drawn on top.
 */
export function CratePanel(props: CratePanelProps) {
  const { tab, onTab, onClose, onOpen, crates, crateId, onCrate, favorites, items, name, suggestions } = props;
  const sheet = useSheetModule();
  const actions = usePlayerActions();
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** The crate being put in order, by id. */
  const [arranging, setArranging] = useState<string | null>(null);
  const done = useRef(false);
  // What the panel shows while it slides away.
  const [last, setLast] = useState<CrateTab>("playlist");
  if (tab && tab !== last) setLast(tab);
  // Opened again, it is a crate again, not one half put in order.
  const [was, setWas] = useState(tab);
  if (tab !== was) {
    setWas(tab);
    if (!was) setArranging(null);
  }
  const shown = tab ?? last;
  if (!sheet) return null;
  const { ResponsivePanel, PanelViews } = sheet;

  const crate = crates.find((c) => c.id === crateId) ?? crates[0];
  const favIds = new Set(favorites.map((f) => f.id));
  const n = items.length;
  const queue: QueueInit = { source: "crate", label: name.toUpperCase(), items };
  const arrange = shown === "playlist" && crate && n > 1 && arranging === crate.id;

  return (
    <ResponsivePanel
      open={tab !== null}
      onClose={onClose}
      label="Your crate"
      width="min(560px, 50vw)"
      height="84dvh"
      className="relative"
    >
      <PanelViews viewKey={props.exporting ? "export" : "list"} dir={props.exporting ? 1 : -1} onBack={props.exporting ? props.onExportDone : undefined}>
        {props.exporting ? (
          <section aria-label="Export this crate" className="flex min-h-0 flex-1 flex-col">
            <div data-sheet-drag="" className="panel-head touch-none lg:touch-auto">
              <button type="button" onClick={props.onExportDone} aria-label="Back to the crate" className="panel-key">
                <ChevronLeft size={20} aria-hidden />
              </button>
              <h2 className="panel-title">Export</h2>
              <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
                <X size={18} aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">{props.exportSheet}</div>
          </section>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div data-sheet-drag="" className="panel-head touch-none lg:touch-auto">
              <div className="min-w-0 flex-1">
                <Segmented<CrateTab>
                  label="Collection"
                  value={shown}
                  onChange={onTab}
                  options={[
                    { id: "playlist", label: "Crates" },
                    { id: "favorites", label: `Favorites ${favorites.length || ""}`.trim() },
                  ]}
                />
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
                <X size={18} aria-hidden />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {shown === "playlist" && (
                <div className="scrollbar-none flex items-center gap-1.5 overflow-x-auto px-5 pt-4">
                  {crates.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={c.id === crate?.id}
                      onClick={() => {
                        onCrate(c.id);
                        setConfirming(false);
                        setRenaming(false);
                      }}
                      className="pick h-10 px-3.5 text-[14px]"
                    >
                      {c.name}
                      <span className="tabular-nums opacity-75">{c.releases.length}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => onCrate(createCrate().id)}
                    aria-label="New crate"
                    className="pick h-10 px-3 text-[14px]"
                  >
                    <Plus size={16} aria-hidden /> New
                  </button>
                </div>
              )}

              {(n > 0 || (shown === "playlist" && crates.length > 1)) && (
                <div className="px-5 pb-3 pt-4">
                  {shown === "playlist" && renaming ? (
                    <input
                      autoFocus
                      defaultValue={crate?.name}
                      aria-label="Crate name"
                      onBlur={(e) => {
                        if (crate) renameCrate(crate.id, e.target.value);
                        setRenaming(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          // Back out of the name, not out of the panel.
                          e.preventDefault();
                          e.stopPropagation();
                          e.nativeEvent.stopImmediatePropagation();
                          e.currentTarget.value = crate?.name ?? "";
                        }
                        if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                      }}
                      className="well font-wide w-full rounded-2xl px-3 py-1.5 text-[26px] font-light leading-tight text-ink outline-none"
                    />
                  ) : (
                    <div className="flex items-start gap-1">
                      <h2 className="font-wide min-w-0 text-[28px] font-light leading-[1.1] tracking-[-0.035em] [overflow-wrap:anywhere]">
                        {shown === "favorites" ? "Favorites" : crate?.name ?? "Crate"}
                      </h2>
                      {shown === "playlist" && (
                        <button type="button" onClick={() => setRenaming(true)} aria-label="Rename this crate" className="panel-key -mt-1.5">
                          <Pencil size={15} aria-hidden />
                        </button>
                      )}
                    {shown === "playlist" && crates.length > 1 && crate && (
                      <button
                        type="button"
                        onClick={() => {
                          // A crate with records in it asks first.
                          if (crate.releases.length > 0 && !confirming) {
                            setConfirming(true);
                            return;
                          }
                          setConfirming(false);
                          const undo = deleteCrate(crate.id);
                          if (crate.releases.length) {
                            request("pulsar-toast", {
                              text: `${crate.name} deleted.`,
                              undo: () => {
                                undo();
                                onCrate(crate.id);
                              },
                            });
                          }
                        }}
                        onBlur={() => setConfirming(false)}
                        aria-label={confirming ? `Delete ${crate.name} and its ${n} ${n === 1 ? "record" : "records"}` : "Delete this crate"}
                        className={`press-key -mt-1.5 ml-auto flex h-11 flex-shrink-0 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold ${
                          confirming ? "bg-rose text-deck" : "text-ink/70 hover:text-ink"
                        }`}
                      >
                        {confirming ? <Check size={16} aria-hidden /> : <Trash2 size={16} aria-hidden />}
                        {confirming && "Delete crate"}
                      </button>
                    )}
                    </div>
                  )}
                  <p className="mt-1 text-[14px] text-ink/70">
                    {arrange ? "The order they play in, and export in. Take one by its grip and move it." : `${n} ${n === 1 ? "record" : "records"}`}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {arrange && (
                      <button type="button" autoFocus onClick={() => {
                          done.current = true;
                          setArranging(null);
                        }} className="play-key press-key flex h-11 items-center gap-2 px-5">
                        <Check size={17} aria-hidden />
                        <span className="key-legend">Done</span>
                      </button>
                    )}
                    {n > 0 && !arrange && (
                      <>
                        <button
                          type="button"
                          onClick={() => actions.playFrom({ ...queue, mode: "cont" }, 0)}
                          className="play-key press-key flex h-11 items-center gap-2 px-5"
                        >
                          <Play size={16} fill="currentColor" aria-hidden />
                          <span className="key-legend">Play all</span>
                        </button>
                        <button
                          type="button"
                          onClick={props.onExport}
                          aria-label={`Export ${n} to a playlist`}
                          className="deck-key press-key flex h-11 items-center gap-2 px-4"
                        >
                          <Upload size={16} className="text-aqua" aria-hidden />
                          <span className="key-legend">Export</span>
                        </button>
                        {shown === "playlist" && crate && n > 1 && (
                          <button
                            type="button"
                            onClick={() => setArranging(crate.id)}
                            // Back where they were before they went to change it.
                            ref={(key) => {
                              if (key && done.current) key.focus();
                              if (key) done.current = false;
                            }}
                            aria-label={`Change the order of ${crate.name}`}
                            className="deck-key press-key flex h-11 items-center gap-2 px-4"
                          >
                            <ArrowUpDown size={16} className="text-rose" aria-hidden />
                            <span className="key-legend">Arrange</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={props.onVideo}
                          // Start the ~270 kB of Player and composition on the
                          // way to the tap. Not on focus, which would fetch it
                          // for everyone who tabs past.
                          onPointerEnter={preloadCrateVideo}
                          aria-label={`Make a recap video of ${n} record${n === 1 ? "" : "s"}`}
                          className="deck-key press-key flex h-11 items-center gap-2 px-4"
                        >
                          <Clapperboard size={16} className="text-peach" aria-hidden />
                          <span className="key-legend">Video</span>
                        </button>
                        <PanelLink
                          href={`/experience?crate=${encodeURIComponent(shown === "favorites" ? "favorites" : crate?.id ?? "")}`}
                          onLeave={onClose}
                          prefetch={false}
                          aria-label={`Dig through ${shown === "favorites" ? "your favorites" : crate?.name ?? "this crate"} in 3D`}
                          className="deck-key press-key flex h-11 items-center gap-2 px-4"
                        >
                          <Box size={16} className="text-lilac" aria-hidden />
                          <span className="key-legend">3D</span>
                        </PanelLink>
                        {shown === "playlist" && crate && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              request("pulsar-ai-ask", { crate: crate.name });
                            }}
                            aria-label={`Ask the Selector about ${crate.name}`}
                            className="deck-key press-key flex h-11 items-center gap-2 px-4"
                          >
                            <Sparkles size={16} className="text-peach" aria-hidden />
                            <span className="key-legend">Ask</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {n > 1 && !arrange && (
                <CrateFlip
                  key={shown === "favorites" ? "favorites" : crate?.id}
                  items={items}
                  queue={queue}
                  onOpen={(r) => {
                    onClose();
                    onOpen(r);
                  }}
                />
              )}

              {arrange ? (
                <Arrange key={crate.id} crateId={crate.id} items={items} queue={queue} />
              ) : n === 0 ? (
                <EmptyCrate tab={shown} suggestions={suggestions} />
              ) : (
                <ul className="space-y-0.5 px-3.5 pb-6">
                  {items.map((r, i) => (
                    <CrateRow
                      key={r.id}
                      release={r}
                      queue={queue}
                      index={i}
                      fav={favIds.has(r.id)}
                      onOpen={() => {
                        onClose();
                        onOpen(r);
                      }}
                      onShare={() => props.onShare(r)}
                      onRemove={() => {
                        const undo = shown === "favorites" ? removeFavorite(r.id) : removeFromCrate(crate.id, r.id);
                        request("pulsar-toast", { text: `${r.title} removed.`, undo });
                      }}
                      removeLabel={`Remove ${r.title} from ${shown === "favorites" ? "favorites" : "this crate"}`}
                    />
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </PanelViews>
      {props.children}
    </ResponsivePanel>
  );
}
