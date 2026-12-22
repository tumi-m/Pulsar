import { TASTED_KEYS } from "./taste";
import {
  COL_BREAKPOINTS,
  COLS_WIDE,
  GRID_MAX,
  GRID_MIN,
  GROUP_THRESHOLDS,
  COMPACT_MIN,
  COMPACT_ROOM,
  ZOOM_KEY,
} from "./grid";

/**
 * Pulsar — the pre-paint script (docs/redesign.md §4.3 "Columns from CSS").
 *
 * The grid's column count depends on the viewport width and the visitor's
 * stored pinch zoom, neither of which the server knows. It used to be React
 * state that started at 3 and corrected itself after hydration: every phone
 * load painted three columns, then two, and the whole grid shifted (CLS 0.57).
 *
 * This inline script runs in <head> before the body is parsed. It reads
 * innerWidth and localStorage, and sets on <html>:
 *
 *   style --cols     the column count the grid's CSS repeats
 *   data-cols        the same, for selectors
 *   data-group       day | month | year | none (which date headers show)
 *   data-tasted      the survey was answered or declined (components/TasteInvite)
 *   data-compact     present from COMPACT_MIN columns of under COMPACT_ROOM px (tile controls hide)
 *
 * so the server HTML paints with the right columns and grouping. The grid
 * (components/ReleaseGrid.tsx) writes the same attributes after hydration,
 * from lib/grid. The script is generated from lib/grid's constants rather than
 * written by hand, and test/prepaint.test.ts runs it against lib/grid's
 * functions for every width and zoom, so the two can't disagree.
 *
 * Everything is inside try/catch: storage can throw (privacy modes), and a
 * script error here must never stop the page. With no script at all (no JS,
 * or a CSP without a nonce), app/styles/grid.css carries media-query
 * fallbacks for --cols.
 */
export function buildPrepaintScript(): string {
  // w<640?2:w<768?3:…:6 — the breakpoints, in order.
  const base = COL_BREAKPOINTS.map(([max, cols]) => `w<${max}?${cols}:`).join("") + COLS_WIDE;
  const T = GROUP_THRESHOLDS;
  const group = `c>=${T.year}?"year":c>=${T.month}?"month":c>=${T.day}?"day":"none"`;
  return (
    "(function(){try{" +
    "var d=document.documentElement,w=innerWidth,z=0;" +
    // parseZoom: a whole number, anything unreadable is 0.
    `try{if(${TASTED_KEYS.map((k) => `localStorage.getItem(${JSON.stringify(k)})`).join("||")})d.setAttribute("data-tasted","")}catch(e){}` +
    `try{z=Math.round(+localStorage.getItem(${JSON.stringify(ZOOM_KEY)}));if(!isFinite(z))z=0}catch(e){z=0}` +
    `var c=Math.max(${GRID_MIN},Math.min(${GRID_MAX},(${base})+z));` +
    'd.style.setProperty("--cols",String(c));' +
    'd.setAttribute("data-cols",String(c));' +
    `d.setAttribute("data-group",${group});` +
    `if(c>=${COMPACT_MIN}&&w<c*${COMPACT_ROOM})d.setAttribute("data-compact","");else d.removeAttribute("data-compact")` +
    "}catch(e){}})()"
  );
}

/** The inline <head> script (app/layout.tsx). */
export const PREPAINT_SCRIPT = buildPrepaintScript();
