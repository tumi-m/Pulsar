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

/**
 * Say while the wall is up against the controls (html[data-wall]), dates or no
 * dates: only then is there anything for them to veil. `mark` stands where the
 * controls' foot meets the wall's top. Everything over the top of the screen
 * counts, however far, so a jump down the page can't get past unseen.
 */
export function watchWall(mark: HTMLElement): () => void {
  const html = document.documentElement;
  if (typeof IntersectionObserver === "undefined") return () => {};
  const io = new IntersectionObserver(([e]) => html.toggleAttribute("data-wall", e.isIntersecting), { rootMargin: "100000px 0px -100% 0px" });
  io.observe(mark);
  return () => {
    io.disconnect();
    html.removeAttribute("data-wall");
  };
}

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
  };
}
