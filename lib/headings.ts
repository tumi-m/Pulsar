/**
 * The wall's date headings all stick to the same line under the controls, in
 * one grid, so nothing pushes an old one off when the next arrives: they were
 * printed one over another. This keeps the latest and hides the rest
 * (`data-past`, app/styles/grid.css). It watches the strip they stick in, not
 * the scroll, so scrolling costs nothing between one heading and the next.
 */
const all = new Set<HTMLElement>();
const there = new Set<HTMLElement>();
let watch: IntersectionObserver | null = null;
/** A heading's own height: the old one goes as the new one touches it. */
const ROOM = 64;

function settle() {
  let last: HTMLElement | null = null;
  for (const el of there) if (!last || last.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) last = el;
  for (const el of all) el.toggleAttribute("data-past", el !== last && there.has(el));
  // The wall is up against the controls: only now is there anything to veil.
  document.documentElement.toggleAttribute("data-wall", last !== null);
}

function start() {
  watch?.disconnect();
  there.clear();
  const [one] = all;
  if (!one) return void (watch = null);
  const line = parseFloat(getComputedStyle(one).top) || 0;
  const below = Math.max(0, window.innerHeight - line - ROOM);
  watch = new IntersectionObserver(
    (seen) => {
      for (const e of seen) there[e.isIntersecting ? "add" : "delete"](e.target as HTMLElement);
      settle();
    },
    { rootMargin: `-${line}px 0px -${below}px 0px` }
  );
  for (const el of all) watch.observe(el);
}

let resizing = 0;
const onResize = () => {
  clearTimeout(resizing);
  resizing = window.setTimeout(start, 200);
};

/** Take a heading on. Returns its removal. */
export function watchHeading(el: HTMLElement): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  if (!all.size) window.addEventListener("resize", onResize, { passive: true });
  all.add(el);
  if (watch) watch.observe(el);
  else start();
  return () => {
    all.delete(el);
    there.delete(el);
    watch?.unobserve(el);
    if (all.size) return;
    window.removeEventListener("resize", onResize);
    clearTimeout(resizing);
    watch?.disconnect();
    watch = null;
    document.documentElement.removeAttribute("data-wall");
  };
}
