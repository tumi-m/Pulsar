/**
 * Pulsar — what the visitor collects
 *
 * Rest on a cover and what is behind it slides out: a record, a tape, a CD, a
 * floppy or a USB stick (components/PhysicalMedia.tsx). Chosen in the filters
 * and the menu, kept in localStorage.
 */

export type MediaFormat = "vinyl" | "cassette" | "cd" | "floppy" | "usb";

export interface FormatMeta {
  id: MediaFormat;
  label: string;
  glyph: string; // small emoji-ish marker for the picker
  blurb: string;
}

export const FORMATS: FormatMeta[] = [
  { id: "vinyl", label: "Vinyl", glyph: "⬤", blurb: "Slides out of its sleeve" },
  { id: "cassette", label: "Cassette", glyph: "▭", blurb: "A tinted tape" },
  { id: "cd", label: "CD", glyph: "◎", blurb: "Catches the light" },
  { id: "floppy", label: "Floppy", glyph: "▢", blurb: "Shutter first" },
  { id: "usb", label: "USB", glyph: "⬒", blurb: "A stick with a light" },
];

const KEY = "pulsar_format_v1";

export function loadFormat(): MediaFormat {
  try {
    const v = localStorage.getItem(KEY) as MediaFormat | null;
    if (v && FORMATS.some((f) => f.id === v)) return v;
  } catch {
    /* noop */
  }
  return "vinyl";
}

export function saveFormat(f: MediaFormat): void {
  try {
    localStorage.setItem(KEY, f);
  } catch {
    /* noop */
  }
}
