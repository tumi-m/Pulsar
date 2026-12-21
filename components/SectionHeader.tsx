"use client";

import { memo, useSyncExternalStore } from "react";
import { relativeDayLabel, type SectionLevel } from "@/lib/grid";

interface SectionHeaderProps {
  level: SectionLevel;
  /** The bucket: YYYY-MM-DD for a day, which is what "Today" is checked against. */
  bucket: string;
  /** The server's label: an absolute date, month or year. */
  label: string;
  /** Records in the bucket (the tape-length slot on the spine). */
  count: number;
}

/* The viewer's calendar day is a client fact: nothing to subscribe to, read
   once the page has hydrated. The server snapshot is null, so hydration
   renders the server's absolute label and React re-renders the header with
   "Today" / "Yesterday" straight after, without a hydration mismatch. */
const noSubscribe = () => () => {};
const serverNull = () => null;

/**
 * A date header in the grid (docs/redesign.md §4.3): a full-width grid item
 * interleaved before the first record of its day, month or year.
 *
 * All three levels are always in the tree while the Latest view is unfiltered
 * by search; CSS shows only the level `html[data-group]` names
 * (app/styles/grid.css), so a pinch that changes the grouping mounts nothing.
 * The band is opaque deck and sticky under the navbar; the label is a cassette
 * spine: J-card paper, a ruled edge, the date in heavy caps, the count where
 * the tape length goes.
 */
function SectionHeaderBase({ level, bucket, label, count }: SectionHeaderProps) {
  const relative = useSyncExternalStore(
    noSubscribe,
    () => (level === "day" ? relativeDayLabel(bucket) : null),
    serverNull,
  );
  return (
    <div className="sec-h col-span-full" data-level={level}>
      <h2 className="sec-h-label">
        <span className="sec-h-title">{relative ?? label}</span>
        <span className="sec-h-count">{count}</span>
      </h2>
    </div>
  );
}

export const SectionHeader = memo(SectionHeaderBase);
