/**
 * Busy flags: what the page is doing, as attributes on `<html>`.
 *
 * Scroll and visibility used to reach the UI through React state — a
 * `scrolling` boolean in the grid re-rendered every tile twice per scroll
 * gesture (720 card renders in a 5 s phone scroll). CSS can react to an
 * attribute on the root without React rendering anything, so the state lives
 * there instead (docs/redesign.md §2.4, §4.1):
 *
 *   data-scrolling      the page is being scrolled. Set from one passive,
 *                       rAF-throttled listener; cleared 150 ms after the last
 *                       scroll event. Never set while `data-scroll-locked` is
 *                       present: a scroll lock pins and restores the body,
 *                       and that restore is not the visitor scrolling.
 *   data-hidden         the tab is hidden (`visibilitychange`).
 *
 * `data-overlay` (useDialog) and `data-scroll-locked` (useScrollLock) are the
 * other two busy flags; they belong to those hooks, not to this module.
 *
 * CSS keys off these: loops pause (app/styles/ambient.css), press scales turn
 * off while scrolling, and so on. Each attribute is written only when its value
 * actually changes, so a scroll gesture costs two attribute writes, not one
 * per frame.
 */

/** How long after the last scroll event the page counts as still scrolling. */
export const SCROLL_IDLE_MS = 150;

const SCROLLING = "data-scrolling";
const HIDDEN = "data-hidden";
const LOCKED = "data-scroll-locked";

interface Running {
  users: number;
  stop: () => void;
}

let running: Running | null = null;

/**
 * Start the busy flags. Idempotent: any number of callers share one scroll
 * listener and one visibility listener. Returns a stop function; the
 * listeners and attributes go away when the last caller has stopped (so React
 * StrictMode's mount → unmount → mount leaves exactly one set running).
 * Calling a stop function more than once is harmless.
 */
export function startBusyFlags(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};

  if (!running) running = { users: 0, stop: install() };
  running.users += 1;

  let stopped = false;
  return () => {
    if (stopped || !running) return;
    stopped = true;
    running.users -= 1;
    if (running.users <= 0) {
      running.stop();
      running = null;
    }
  };
}

function install(): () => void {
  const root = document.documentElement;
  const now = () =>
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();

  const locked = () => root.hasAttribute(LOCKED);

  /* ── data-scrolling ──────────────────────────────────────────── */
  let lastScroll = 0;
  let frame = 0;
  let idle: ReturnType<typeof setTimeout> | null = null;

  const clearScrolling = () => {
    idle = null;
    // Events kept arriving after this timer was set: wait out the remainder
    // rather than re-arming a timer on every event.
    const left = lastScroll + SCROLL_IDLE_MS - now();
    if (left > 0) {
      idle = setTimeout(clearScrolling, left);
      return;
    }
    if (root.hasAttribute(SCROLLING)) root.removeAttribute(SCROLLING);
  };

  const flush = () => {
    frame = 0;
    // A lock can arrive between the event and this frame.
    if (locked()) return;
    if (!root.hasAttribute(SCROLLING)) root.setAttribute(SCROLLING, "");
    if (idle === null) idle = setTimeout(clearScrolling, SCROLL_IDLE_MS);
  };

  const onScroll = () => {
    // Checked at event time too: useScrollLock clears its attribute one frame
    // after restoring the scroll position, and that frame's rAF callbacks run
    // in request order — the lock's first — so a check only in `flush` would
    // see the lock gone and flag the restore as a scroll.
    if (locked()) return;
    lastScroll = now();
    if (!frame) frame = requestAnimationFrame(flush);
  };

  /* ── data-hidden ─────────────────────────────────────────────── */
  const onVisibility = () => {
    if (document.hidden) {
      if (!root.hasAttribute(HIDDEN)) root.setAttribute(HIDDEN, "");
    } else if (root.hasAttribute(HIDDEN)) {
      root.removeAttribute(HIDDEN);
    }
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  onVisibility();

  return () => {
    window.removeEventListener("scroll", onScroll);
    document.removeEventListener("visibilitychange", onVisibility);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (idle !== null) clearTimeout(idle);
    idle = null;
    root.removeAttribute(SCROLLING);
    root.removeAttribute(HIDDEN);
  };
}
