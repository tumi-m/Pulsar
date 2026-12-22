"use client";

import { useEffect, useState } from "react";
import { AnimatePresence } from "motion/react";
import type { Release } from "@/lib/types";
import { getFavorites, getCrates, type Crate } from "@/lib/collection";
import { onRequest, request } from "@/lib/events";
import { lazyPanel } from "@/lib/lazyPanel";
// The recap video sheet: its frame is light and drawn at once; Remotion's
// Player and the composition inside it are fetched the first time Video is
// pressed (or hovered), and a failed fetch is a retryable message in the
// sheet rather than an error that takes the page down.
import { CrateVideoFrame } from "./CrateVideoFrame";

// The panel and its export view are only drawn once asked for: their code
// follows the page.
const CratePanel = lazyPanel(() => import("./CratePanel").then((m) => m.CratePanel));
const ExportSheet = lazyPanel(() => import("./ExportSheet").then((m) => m.ExportSheet));

interface FloatingDockProps {
  onOpen: (r: Release) => void;
  /** Records an empty crate offers to start with. */
  suggestions?: readonly Release[];
}

type Panel = "favorites" | "playlist" | null;

/**
 * The collection's panel: which crate is open, its export view and its recap
 * video. The exports themselves run in components/export/ExportCenter.
 */
export function FloatingDock({ onOpen, suggestions = [] }: FloatingDockProps) {
  const [panel, setPanel] = useState<Panel>(null);
  const [favs, setFavs] = useState<Release[]>([]);
  const [crates, setCrates] = useState<Crate[]>([]);
  const [activeCrateId, setActiveCrateId] = useState<string>("default");
  const [exporting, setExporting] = useState(false);
  // Crate → recap video sheet (it owns its own Back/Escape entry). Holds the
  // crate it was opened on; see videoKey below for why.
  const [videoFor, setVideoFor] = useState<string | null>(null);

  const refresh = () => {
    setFavs(getFavorites());
    const cs = getCrates();
    setCrates(cs);
    setActiveCrateId((id) => (cs.some((c) => c.id === id) ? id : cs[0]?.id ?? "default"));
  };

  const activeCrate = crates.find((c) => c.id === activeCrateId) ?? crates[0];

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
  // A coverless record gets a sleeve of its own (see <Artwork>).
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
      else {
        await navigator.clipboard.writeText(url);
        request("pulsar-toast", "Link copied");
      }
    } catch {
      /* cancelled */
    }
  }

  const name = panel === "favorites" ? "Pulsar favorites" : activeCrate?.name ?? "Pulsar crate";
  const close = () => {
    setExporting(false);
    setPanel(null);
  };

  return (
    <CratePanel
      tab={panel}
      onTab={(t) => {
        setExporting(false);
        setPanel(t);
      }}
      onClose={close}
      onOpen={onOpen}
      crates={crates}
      crateId={activeCrateId}
      onCrate={(id) => {
        refresh();
        setActiveCrateId(id);
      }}
      favorites={favs}
      items={items}
      name={name}
      suggestions={suggestions}
      exporting={exporting}
      onExport={() => setExporting(true)}
      onExportDone={() => setExporting(false)}
      onVideo={() => setVideoFor(videoKey)}
      onShare={shareRelease}
      exportSheet={<ExportSheet crateName={name} records={items} onStarted={close} />}
    >
      <AnimatePresence>
        {videoOpen && items.length > 0 && (
          <CrateVideoFrame key="video" crateName={name} releases={items} onClose={() => setVideoFor(null)} />
        )}
      </AnimatePresence>
    </CratePanel>
  );
}
