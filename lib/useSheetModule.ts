"use client";

import { useEffect, useState } from "react";
import { loadWithRetry } from "./lazyPanel";

/**
 * The panel primitives (components/ui/Sheet), fetched just after the page
 * rather than with it: every panel renders nothing until it is opened, so they
 * stay out of "/"'s First Load JS (docs/redesign.md §3). Each panel asks when
 * it mounts, so they are here long before the first tap; a tap that beats them
 * gets its panel the moment they land, sliding in as usual.
 */
export type SheetModule = typeof import("@/components/ui/Sheet");
let sheetModule: SheetModule | null = null;
let sheetLoading: Promise<SheetModule> | null = null;

/** Between one round of tries and the next, when the connection doesn't say it is back. */
const REST_MS = 20_000;

/**
 * Every panel in Pulsar is made of this: without it the menu, the crate and
 * the album all stay shut. One failed load used to settle that for the visit,
 * so it keeps asking, at once when the connection comes back.
 */
function loadSheet(): Promise<SheetModule> {
  sheetLoading ??= (async () => {
    for (;;) {
      const m = await loadWithRetry<SheetModule | null>(() => import("@/components/ui/Sheet"), null, [1_500, 5_000, REST_MS]);
      if (m) return (sheetModule = m);
    }
  })();
  return sheetLoading;
}

export function useSheetModule(): SheetModule | null {
  const [mod, setMod] = useState(sheetModule);
  useEffect(() => {
    if (mod) return;
    let live = true;
    void loadSheet().then((m) => live && setMod(m));
    return () => {
      live = false;
    };
  }, [mod]);
  return mod;
}
