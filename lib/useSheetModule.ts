"use client";

import { useEffect, useState } from "react";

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

function loadSheet(): Promise<SheetModule> {
  sheetLoading ??= import("@/components/ui/Sheet").then((m) => (sheetModule = m));
  return sheetLoading;
}

export function useSheetModule(): SheetModule | null {
  const [mod, setMod] = useState(sheetModule);
  useEffect(() => {
    if (mod) return;
    let live = true;
    loadSheet().then(
      (m) => live && setMod(m),
      () => {
        sheetLoading = null; // a failed chunk load can be retried by the next mount
      }
    );
    return () => {
      live = false;
    };
  }, [mod]);
  return mod;
}
