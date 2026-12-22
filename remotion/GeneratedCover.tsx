import { useLayoutEffect, useState } from "react";
import { Img, useDelayRender } from "remotion";
import { printSleeve } from "../lib/sleeve/print";
import type { NormalizedRecord } from "./props";
import { COLOR } from "./tokens";

/** Printed once each, at the size a cover is shown, and kept: a record appears two or three times. */
const PRINT = 800;
const kept = new Map<string, string>();
const keyOf = (r: NormalizedRecord) => `${r.artist}|${r.title}`.toLowerCase();

/**
 * The cover of a record that has no artwork, or whose artwork fails to load:
 * the very sleeve the site prints for it (lib/sleeve), as a picture, because
 * that is what every one of the three renderers can draw.
 */
export function GeneratedCover({ record, size, radius = 0 }: { record: NormalizedRecord; size: number; radius?: number }) {
  const key = keyOf(record);
  const [src, setSrc] = useState(() => kept.get(key) ?? null);
  const { delayRender, continueRender } = useDelayRender();
  useLayoutEffect(() => {
    if (kept.has(key)) return setSrc(kept.get(key)!);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = PRINT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let on = true;
    const handle = delayRender(`Printing a sleeve for ${record.title}`);
    const type = getComputedStyle(document.body).fontFamily || "sans-serif";
    // Asked for by name: a canvas doesn't wait for a face the page hasn't used yet.
    Promise.all([500, 700, 800].map((w) => document.fonts?.load(`${w} 40px ${type}`)))
      .catch(() => null)
      .then(() => printSleeve(ctx, PRINT, record.artist, record.title, record.genre))
      .then(() => {
        kept.set(key, canvas.toDataURL("image/jpeg", 0.9));
        if (on) setSrc(kept.get(key)!);
      })
      .catch((err: unknown) => console.warn("Crate video: a sleeve failed to print", err))
      .finally(() => continueRender(handle));
    return () => {
      on = false;
    };
  }, [key, record, delayRender, continueRender]);
  const box = { display: "block", width: size, height: size, borderRadius: radius, backgroundColor: COLOR.deck700 } as const;
  return src ? <Img src={src} style={{ ...box, maxWidth: "none" }} /> : <div style={box} />;
}
