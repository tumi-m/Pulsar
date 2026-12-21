"use client";

import { memo, useSyncExternalStore } from "react";
import { relativeDayLabel, type SectionLevel } from "@/lib/grid";

interface SectionHeaderProps {
  level: SectionLevel;
  /** The bucket: YYYY-MM-DD for a day, which is what "Today" is checked against. */
  bucket: string;
  /** The server's label: an absolute date, month or year. */
  label: string;
  /** Records in the section. */
  count: number;
  /** A range of dates: never "Today". */
  range: boolean;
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
 * The band is the shelf's own colour and sticky under the control band.
 */
function SectionHeaderBase({ level, bucket, label, count, range }: SectionHeaderProps) {
  const relative = useSyncExternalStore(
    noSubscribe,
    () => (level === "day" && !range ? relativeDayLabel(bucket) : null),
    serverNull,
  );
  return (
    <div className="sec-h col-span-full" data-level={level}>
      <h2 className="sec-h-label">
        <span className="sec-h-title">{relative ?? label}</span>
        <span className="sec-h-count">
          {count} {count === 1 ? "record" : "records"}
        </span>
      </h2>
    </div>
  );
}

export const SectionHeader = memo(SectionHeaderBase);
