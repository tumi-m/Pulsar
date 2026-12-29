import type { Release } from "./types";
import { dateFormat, formatDate, localISODate } from "./utils";

/**
 * Pulsar — Grid helpers (pure)
 *
 * The grid's behaviour-defining numbers live here, once: the column range, the
 * width breakpoints, the pinch clamp and the date-grouping thresholds. Two
 * consumers read them and must agree to the pixel:
 *
 *   - components/ReleaseGrid.tsx, after hydration (resize, pinch, view changes);
 *   - lib/prepaint.ts, the inline <head> script that sets the columns before
 *     the first paint. It is generated from these constants, and
 *     test/prepaint.test.ts runs it against the functions below for every
 *     width/zoom pair, so the two cannot drift.
 */

export const GRID_MIN = 2;
export const GRID_MAX = 8;

/**
 * Width → base column count, before the pinch zoom: each pair is
 * [exclusive max width, columns]; wider than the last pair is COLS_WIDE.
 * These are Tailwind's sm/md/lg/xl breakpoints, which the grid's CSS
 * fallbacks (app/styles/grid.css) repeat for a visit without JS.
 */
export const COL_BREAKPOINTS: readonly (readonly [maxWidth: number, cols: number])[] = [
  [640, 2],
  [768, 3],
  [1024, 4],
  [1280, 5],
];
export const COLS_WIDE = 6;

/** Columns at which the Latest view starts grouping by day, month and year. */
export const GROUP_THRESHOLDS = { day: 5, month: 6, year: 7 } as const;

/**
 * From this many columns, and with less than this much of the window each, the
 * tiles are too small for overlay controls. Both, because five columns on a
 * laptop are roomy and five on a phone are stamps.
 */
export const COMPACT_MIN = 5;
export const COMPACT_ROOM = 150;

/** localStorage key of the pinch zoom (a delta from the width's base columns). */
export const ZOOM_KEY = "pulsar_grid_zoom";

/** The base column count for a viewport width (window.innerWidth). */
export function colsForWidth(w: number): number {
  for (const [max, cols] of COL_BREAKPOINTS) if (w < max) return cols;
  return COLS_WIDE;
}

/** Clamp a column count to the 2–8 range the grid supports. */
export function clampCols(n: number): number {
  return Math.max(GRID_MIN, Math.min(GRID_MAX, n));
}

/** Resolved column count from the width-derived base plus the pinch zoom delta. */
export function computeCols(baseCols: number, zoom: number): number {
  return clampCols(baseCols + zoom);
}

/**
 * The stored zoom delta, read the way the pre-paint script reads it: a number
 * rounded to a whole column, anything unreadable (missing, garbage, ±Infinity)
 * as no zoom.
 */
export function parseZoom(raw: string | null | undefined): number {
  const n = Math.round(Number(raw ?? 0));
  return Number.isFinite(n) ? n : 0;
}

export type Grouping = "none" | "day" | "month" | "year";
export type SectionLevel = Exclude<Grouping, "none">;

/** The grouping a column count calls for, thresholds only (no view rules). */
export function groupForCols(cols: number): Grouping {
  if (cols >= GROUP_THRESHOLDS.year) return "year";
  if (cols >= GROUP_THRESHOLDS.month) return "month";
  if (cols >= GROUP_THRESHOLDS.day) return "day";
  return "none";
}

/** Tiles too small for their overlay controls (`html[data-compact]`). */
export function isCompact(cols: number, width: number): boolean {
  return cols >= COMPACT_MIN && width < cols * COMPACT_ROOM;
}

export interface GroupingInputs {
  cols: number;
  /** Only the date-ordered "Latest" view groups; popularity/relevance views don't. */
  view: string;
  searching: boolean;
}

/** What the wall is in order of: the date, how much it is played, or their taste. */
export type ViewMode = "latest" | "streamed" | "foryou";

/**
 * Date-section grouping coarsens as you zoom out: day → month → year.
 * Thresholds: cols >= 5 → day, >= 6 → month, >= 7 → year. Disabled outside
 * the "latest" view and while searching (the "Latest-view-only" rule).
 *
 * An open album no longer turns grouping off: the headers are CSS-only now
 * (`html[data-group]`), so the album push keeps the grid exactly as grouped
 * as it was, and opening an album changes nothing but the columns.
 */
export function gridGrouping({ cols, view, searching }: GroupingInputs): Grouping {
  if (searching || view !== "latest") return "none";
  return groupForCols(cols);
}

/** The `<html>` attributes a column count resolves to (besides --cols itself). */
export interface GridAttrs {
  cols: number;
  group: Grouping;
  compact: boolean;
}

/**
 * What the pre-paint script writes on <html> for a width and a stored zoom.
 * The first paint is always the Latest view with no search, so the grouping
 * follows the thresholds alone; the grid takes over after hydration.
 */
export function prepaintAttrs(width: number, zoom: number): GridAttrs {
  const cols = computeCols(colsForWidth(width), zoom);
  return { cols, group: groupForCols(cols), compact: isCompact(cols, width) };
}

const UNDATED = "undated";
const isUndated = (d: string) => !d || d.startsWith("1900");

const bucketOf = (d: string, level: SectionLevel): string => {
  if (isUndated(d)) return UNDATED;
  return level === "year" ? d.slice(0, 4) : level === "month" ? d.slice(0, 7) : d;
};

const firstOf = (d: string) => new Date(`${d.slice(0, 7)}-01T00:00:00Z`);
const monthYear = dateFormat({ month: "long", year: "numeric" });
const monthOnly = dateFormat({ month: "long" });

/** A bucket's label with absolute dates only: the same on the server and the client. */
const absoluteLabel = (d: string, level: SectionLevel): string => {
  if (isUndated(d)) return "Release date unknown";
  if (level === "day") return formatDate(d);
  if (level === "month") return monthYear(firstOf(d));
  return d.slice(0, 4);
};

/**
 * "Today" or "Yesterday" for a day bucket's date, on the viewer's calendar
 * (see localISODate), or null for any other day. The server can't know the
 * viewer's day, so SectionHeader swaps this in after mount over the absolute
 * date the server rendered.
 */
export function relativeDayLabel(date: string, now: number = Date.now()): string | null {
  if (date === localISODate(now)) return "Today";
  if (date === localISODate(now, -1)) return "Yesterday";
  return null;
}

export interface DateSection {
  key: string;
  label: string;
  items: Release[];
  from: number;
}

/**
 * Build dated sections from a newest-first list, preserving order and starting a
 * new section whenever the bucket key changes. `from` keeps each item's global
 * index so taste sizing / entrance stagger stay consistent with the flat grid.
 *
 * `now` is injectable so the "Today"/"Yesterday" labels are deterministic in tests.
 *
 * The grid no longer renders sections (it interleaves the headers from
 * buildAllSectionHeaders into one flat tree); this stays for anything that
 * wants a list grouped by date.
 */
export function buildDateSections(
  releases: Release[],
  grouping: Grouping,
  now: number = Date.now(),
): DateSection[] {
  if (grouping === "none") return [];
  const out: DateSection[] = [];
  releases.forEach((r, i) => {
    const key = bucketOf(r.release_date, grouping);
    const last = out[out.length - 1];
    if (last && last.key === key) {
      last.items.push(r);
      return;
    }
    const label =
      grouping === "day" && key !== UNDATED
        ? relativeDayLabel(r.release_date, now) ?? absoluteLabel(r.release_date, grouping)
        : absoluteLabel(r.release_date, grouping);
    out.push({ key, label, items: [r], from: i });
  });
  return out;
}

export interface SectionHeaderPos {
  level: SectionLevel;
  /** The bucket: YYYY-MM-DD (day), YYYY-MM (month), YYYY (year) or "undated". */
  key: string;
  label: string;
  /** The index of the first item of the bucket: the header goes right before it. */
  beforeIndex: number;
  /** How many consecutive items the section holds. */
  count: number;
  /** It covers more than one date, so its label is a range. */
  range: boolean;
}

const LEVELS: readonly SectionLevel[] = ["year", "month", "day"];

/**
 * A section holds at least this many records before the next date opens a new
 * one: about two rows on a desktop. A header takes a full row, so one per
 * month over a catalogue that releases one or two records a month left the
 * page four-fifths empty. Sparse neighbours share a header with a range.
 */
export const SECTION_MIN: Readonly<Record<SectionLevel, number>> = { day: 9, month: 11, year: 13 };
/**
 * How many columns each level is shown at (GROUP_THRESHOLDS; by year there is
 * a wider one too, only ever by pinching). A section ends where its last row
 * is full, so a new date never leaves half a row of night behind it.
 */
export const SECTION_ROW: Readonly<Record<SectionLevel, number>> = { day: 5, month: 6, year: 7 };
/** Each section's newest record is two by two: three places more than its count. */
const LEAD = 3;

/** "August – November 2024", "Dec 12 – Dec 20, 2024", "2019 – 2023": oldest to newest. */
export function rangeLabel(newest: string, oldest: string, level: SectionLevel): string {
  if (bucketOf(newest, level) === bucketOf(oldest, level)) return absoluteLabel(newest, level);
  if (level === "year") return `${oldest.slice(0, 4)} – ${newest.slice(0, 4)}`;
  const sameYear = newest.slice(0, 4) === oldest.slice(0, 4);
  if (level === "month") {
    const from = (sameYear ? monthOnly : monthYear)(firstOf(oldest));
    return `${from} – ${absoluteLabel(newest, level)}`;
  }
  const from = formatDate(oldest);
  return `${sameYear ? from.replace(/,.*$/, "") : from} – ${formatDate(newest)}`;
}

/**
 * Every header of every level, for one flat grid. All three levels are built,
 * so changing the grouping is a CSS change (`html[data-group]` shows one
 * level) rather than a new tree.
 *
 * A header goes before the first item of a date, once the section before it
 * holds at least `min` records; until then the date joins that section and
 * its label becomes a range. Undated records never join a dated section.
 * Given the columns (`row`), it also runs on to the end of its last row, and
 * a date may be shared between two sections; one date alone is never cut up.
 *
 * Ordered by position, and at the same position year → month → day, the
 * order the grid interleaves them in.
 *
 * Labels are absolute: this runs on the server too, and the viewer's "Today"
 * is only known after mount (SectionHeader swaps it in for a section that is
 * exactly one day).
 */
export function buildAllSectionHeaders(
  releases: readonly Release[],
  min: Readonly<Record<SectionLevel, number>> = SECTION_MIN,
  row?: Readonly<Record<SectionLevel, number>>,
): SectionHeaderPos[] {
  const out: SectionHeaderPos[] = [];
  const open: Partial<Record<SectionLevel, { h: SectionHeaderPos; newest: string; last: string }>> = {};
  releases.forEach((r, i) => {
    const d = r.release_date;
    for (const level of LEVELS) {
      const key = bucketOf(d, level);
      const cur = open[level];
      if (cur) {
        const same = cur.last === key;
        const flush = !row || (cur.h.count + LEAD) % row[level] === 0;
        const full = cur.h.count >= min[level] && flush;
        const joins = !full && key !== UNDATED && cur.last !== UNDATED;
        if ((same && !(row && full && cur.h.range)) || joins) {
          cur.h.count++;
          if (!same) {
            cur.last = key;
            cur.h.label = rangeLabel(cur.newest, d, level);
            cur.h.range = true;
          }
          continue;
        }
      }
      const h: SectionHeaderPos = { level, key, label: absoluteLabel(d, level), beforeIndex: i, count: 1, range: false };
      open[level] = { h, newest: d, last: key };
      out.push(h);
    }
  });
  return out;
}
