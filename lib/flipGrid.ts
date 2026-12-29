/**
 * Pulsar — FLIP for the grid (docs/redesign.md §4.3, the album "push" and pinch).
 *
 * When the grid's columns change (the desktop album opens and the grid takes
 * the left half in 3 columns, or a pinch steps the density), every tile jumps
 * to a new box in one layout. FLIP turns that jump into motion without React:
 *
 *   const first = measure(grid);           // First: rects of the tiles in view
 *   …change --cols / html[data-detail]…    // the one layout
 *   play(first, grid, { anchorId, reduced }); // Last, Invert, Play
 *
 * `play` keeps the anchor tile where the visitor was looking (an instant
 * scrollBy), re-measures the same tiles, and starts one WAAPI transform per
 * tile from its old box to its new one on the spring's curve, the same curve
 * as the panel that pushes the grid. Transform-only animations run on the
 * compositor, so the tiles move while React mounts the panel.
 *
 * The curve is lib/motion's SPRING_CSS, read from its CSS twins `--spring` and
 * `--spring-ms` on :root (app/globals.css; test/motion.test.ts keeps them
 * equal to SPRING_CSS). Reading the tokens rather than importing SPRING_CSS
 * keeps the spring simulation that computes it off the home page's bundle,
 * where nothing else needs it.
 *
 * Only tiles in view are measured (an IntersectionObserver per container keeps
 * the set; content-visibility tiles off-screen have no useful rect), at most
 * 24 of them. Under reduced motion nothing animates: the reflow is instant,
 * and only the anchor is kept in place, which is a position, not a motion.
 */

const ITEM = "[data-release-id]";
const ID_ATTR = "data-release-id";

export interface VisibleTracker {
  /** The container's items that currently intersect the viewport. */
  readonly visible: ReadonlySet<Element>;
  /** Stop observing; the container forgets this tracker. */
  disconnect(): void;
}

interface TrackerState extends VisibleTracker {
  visible: Set<Element>;
}

const trackers = new WeakMap<Element, TrackerState>();

/**
 * Track which of a container's `[data-release-id]` children intersect the
 * viewport, with one IntersectionObserver (plus a childList observer, so tiles
 * appended by infinite scroll are observed too). One tracker per container:
 * calling it again returns the live one.
 */
export function createVisibleTracker(container: Element): VisibleTracker {
  const existing = trackers.get(container);
  if (existing) return existing;

  const visible = new Set<Element>();
  const supported = typeof IntersectionObserver !== "undefined";
  const io = supported
    ? new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target);
          else visible.delete(e.target);
        }
      })
    : null;
  const watch = (n: Node) => {
    if (io && n instanceof Element && n.matches(ITEM)) io.observe(n);
  };
  const unwatch = (n: Node) => {
    if (!(n instanceof Element)) return;
    io?.unobserve(n);
    visible.delete(n);
  };
  container.querySelectorAll(ITEM).forEach(watch);
  const mo =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver((recs) => {
          for (const r of recs) {
            r.addedNodes.forEach(watch);
            r.removedNodes.forEach(unwatch);
          }
        })
      : null;
  mo?.observe(container, { childList: true });

  const tracker: TrackerState = {
    visible,
    disconnect() {
      io?.disconnect();
      mo?.disconnect();
      visible.clear();
      if (trackers.get(container) === tracker) trackers.delete(container);
    },
  };
  trackers.set(container, tracker);
  return tracker;
}

const viewportHeight = () =>
  typeof window === "undefined" ? 0 : window.innerHeight || document.documentElement.clientHeight;

/** In the viewport, vertically (the grid never scrolls sideways). */
const inView = (r: DOMRect) => r.bottom > 0 && r.top < viewportHeight() && r.width > 0;

const idOf = (el: Element) => el.getAttribute(ID_ATTR);

const byDocumentOrder = (a: Element, b: Element) =>
  a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;

/**
 * First: the rects of the container's items in view, by id, in document order,
 * at most `max` of them. `include` (the anchor) is always measured if it is in
 * the container, even past the cap.
 *
 * Reads the container's VisibleTracker; with none yet (or before its first
 * report), falls back to checking every item's rect once.
 */
export function measure(container: Element, max = 24, include?: string | null): Map<string, DOMRect> {
  const out = new Map<string, DOMRect>();
  const tracked = trackers.get(container);
  let candidates: Element[];
  if (tracked && tracked.visible.size > 0) {
    candidates = [...tracked.visible].filter((el) => el.isConnected).sort(byDocumentOrder);
  } else {
    candidates = [...container.querySelectorAll(ITEM)];
  }
  for (const el of candidates) {
    if (out.size >= max) break;
    const id = idOf(el);
    if (!id) continue;
    const r = el.getBoundingClientRect();
    // The tracker's set is current as of its last callback; check the rect.
    if (inView(r)) out.set(id, r);
  }
  if (include && !out.has(include)) {
    const el = find(container, include);
    if (el) out.set(include, el.getBoundingClientRect());
  }
  return out;
}

function find(container: Element, id: string): HTMLElement | null {
  const sel =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? `[${ID_ATTR}="${CSS.escape(id)}"]`
      : `[${ID_ATTR}="${id.replace(/["\\]/g, "\\$&")}"]`;
  return container.querySelector<HTMLElement>(sel);
}

export interface Invert {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}

/**
 * The transform that puts an element whose box is now `last` back on `first`,
 * with transform-origin 0 0: translate by the top-left delta, scale by the
 * size ratio. Null when it's already there (under half a pixel, a thousandth
 * of scale), so nothing is animated for nothing.
 */
export function invert(first: DOMRect, last: DOMRect): Invert | null {
  const dx = first.left - last.left;
  const dy = first.top - last.top;
  const sx = last.width > 0 ? first.width / last.width : 1;
  const sy = last.height > 0 ? first.height / last.height : 1;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) {
    return null;
  }
  return { dx, dy, sx, sy };
}

/** The inverted keyframe as a CSS transform. */
export const invertTransform = ({ dx, dy, sx, sy }: Invert): string =>
  `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;

/** SPRING_CSS's duration and EASE.out, if the tokens are ever missing (globals.css not loaded). */
const FALLBACK = { ms: 402, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/** The spring as CSS: `--spring-ms` and `--spring` from :root. */
export function springTiming(): { ms: number; easing: string } {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return FALLBACK;
  const cs = getComputedStyle(document.documentElement);
  const easing = cs.getPropertyValue("--spring").trim();
  const raw = cs.getPropertyValue("--spring-ms").trim();
  const ms = raw.endsWith("ms") ? parseFloat(raw) : raw.endsWith("s") ? parseFloat(raw) * 1000 : NaN;
  return {
    ms: Number.isFinite(ms) ? ms : FALLBACK.ms,
    easing: easing || FALLBACK.easing,
  };
}

/** The FLIP animation currently running on each element, so a new step can replace it. */
const running = new WeakMap<Element, Animation>();

export interface PlayOptions {
  /** Keep this item's viewport top where it was (an instant scroll). */
  anchorId?: string | null;
  /** Reduced motion: keep the anchor, animate nothing. */
  reduced?: boolean | null;
}

/**
 * Last, Invert, Play. Call right after the layout change that `first` was
 * measured before. Returns the animations it started (none under reduce).
 */
export function play(first: Map<string, DOMRect>, container: Element, o: PlayOptions = {}): Animation[] {
  if (first.size === 0) return [];

  // A previous step's animations still running would offset the new rects:
  // stop them, so "last" is the real layout. `first` already holds where those
  // tiles were drawn mid-flight, so the new animation starts from there.
  const els = new Map<string, HTMLElement>();
  for (const id of first.keys()) {
    const el = find(container, id);
    if (!el) continue;
    els.set(id, el);
    const prev = running.get(el);
    if (prev) {
      running.delete(el);
      prev.cancel();
      el.style.transformOrigin = "";
    }
  }

  // 1. The anchor keeps its viewport top. `behavior: "instant"` overrides the
  //    global `scroll-behavior: smooth` (app/globals.css), which would
  //    otherwise turn this correction into a visible scroll.
  if (o.anchorId) {
    const was = first.get(o.anchorId);
    const el = els.get(o.anchorId);
    if (was && el) {
      const delta = el.getBoundingClientRect().top - was.top;
      if (Math.abs(delta) >= 0.5) window.scrollBy({ top: delta, behavior: "instant" });
    }
  }

  if (o.reduced) return [];
  if (typeof Element === "undefined" || typeof Element.prototype.animate !== "function") return [];

  // 2. Last: the same ids, after the layout change (and the anchor scroll).
  const anims: Animation[] = [];
  const todo: [HTMLElement, Invert][] = [];
  for (const [id, el] of els) {
    const was = first.get(id);
    if (!was) continue;
    const inv = invert(was, el.getBoundingClientRect());
    // By its width both ways: a tile that gains or loses its name on the way is
    // another shape, and the cover in it is still square.
    if (inv) inv.sy = inv.sx;
    if (inv) todo.push([el, inv]);
  }

  // 3. Invert and play, all writes after all reads (no layout thrash).
  if (todo.length === 0) return anims;
  const { ms, easing } = springTiming();
  if (ms <= 0) return anims; // the reduced-motion tokens: an instant reflow
  for (const [el, inv] of todo) {
    el.style.transformOrigin = "0 0";
    const a = el.animate([{ transform: invertTransform(inv) }, { transform: "none" }], {
      duration: ms,
      easing,
    });
    running.set(el, a);
    const done = () => {
      if (running.get(el) !== a) return; // a newer step owns the element
      running.delete(el);
      el.style.transformOrigin = "";
    };
    a.addEventListener("finish", done);
    a.addEventListener("cancel", done);
    anims.push(a);
  }
  return anims;
}
