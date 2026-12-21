"use client";

import { FORMATS, type MediaFormat } from "@/lib/format";
import { Segmented } from "./Segmented";

interface FormatPickerProps {
  active: MediaFormat;
  onChange: (f: MediaFormat) => void;
}

const OPTIONS = FORMATS.map((f) => ({ id: f.id, label: f.label, hint: f.blurb }));

/** How a record is drawn as an object: vinyl, cassette, CD, floppy or USB. */
export function FormatPicker({ active, onChange }: FormatPickerProps) {
  return <Segmented label="Show music as" options={OPTIONS} value={active} onChange={onChange} />;
}
