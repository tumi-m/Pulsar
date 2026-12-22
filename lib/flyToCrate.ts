"use client";

import { knock, throwPath } from "./physics";
import { playSfx } from "./sfx";

/**
 * Fly a record's artwork into the crate button.
 *
 * Adding to the crate is Pulsar's one collecting gesture and it had no visual
 * consequence at all: the icon toggled state somewhere off-screen and that was
 * the whole acknowledgement. On a phone the crate button is usually not even in
 * view, so the tap read as if nothing had happened.
 *
 * Implemented imperatively with the Web Animations API on a cloned node rather
 * than as React state, for three reasons: it must not re-render the grid
 * mid-flight, it must survive the source element unmounting (a filter change
 * during the animation), and it is decoration — if anything here fails the add
 * has already happened regardless.
 */

/** Where the crate lives. Set by whichever control is currently mounted. */
let crateTargetSelector = "[data-crate-target]";

export function setCrateTargetSelector(selector: string) {
  crateTargetSelector = selector;
}

/**
 * The crate key the visitor can actually see. Several are mounted at once (the
 * player bar's, the phone dock's, the navbar's); data-crate-target ranks them,
 * and one that is hidden or off-screen is no place to land.
 */
function pickTarget(): Element | null {
  let best: Element | null = null;
  let bestRank = -1;
  for (const el of document.querySelectorAll(crateTargetSelector)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.bottom <= 0 || r.top >= window.innerHeight) continue;
    const rank = Number(el.getAttribute("data-crate-target")) || 0;
    if (rank > bestRank) {
      best = el;
      bestRank = rank;
    }
  }
  return best;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  } catch {
    return false;
  }
}

/**
 * @param source  the element to fly from — usually the artwork that was tapped
 * @param imageUrl optional explicit artwork; falls back to the source's own
 *                 background or <img>, so a placeholder tile still animates
 */
export function flyToCrate(source: Element | null, imageUrl?: string): void {
  if (typeof window === "undefined") return;
  // The record is in the crate whether or not anything flies, so every path
  // that skips the flight still lands with the sound. Reduced motion asks for
  // less movement, not less feedback. (A no-op unless sounds are switched on.)
  const land = () => playSfx("drop");
  // Motion for its own sake is exactly what this preference is about.
  if (prefersReducedMotion()) return land();
  if (!source) return land();

  const target = pickTarget();
  if (!target) return land(); // crate not on screen — nothing to fly to

  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (from.width === 0 || to.width === 0) return land();

  const img = imageUrl ?? source.querySelector("img")?.getAttribute("src") ?? null;

  // A sleeve is square whatever it was thrown from: a row's is at its left.
  const side = Math.min(from.width, from.height, 220);
  const left = from.width > from.height * 1.5 ? from.left : from.left + (from.width - side) / 2;
  const top = from.top + (from.height - side) / 2;

  const ghost = document.createElement("div");
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${left}px`,
    top: `${top}px`,
    width: `${side}px`,
    height: `${side}px`,
    borderRadius: "3px",
    // Above every panel, below nothing — it is a transient overlay.
    zIndex: "90",
    pointerEvents: "none",
    backgroundColor: "#1d1846",
    backgroundImage: img ? `url(${JSON.stringify(img).slice(1, -1)})` : "none",
    backgroundSize: "cover",
    backgroundPosition: "center",
    boxShadow: "0 12px 40px -8px rgba(0,0,0,.7)",
    willChange: "transform, opacity",
  } as CSSStyleDeclaration);
  document.body.appendChild(ghost);

  const dx = to.left + to.width / 2 - (left + side / 2);
  const dy = to.top + to.height / 2 - (top + side / 2);
  const end = Math.max(0.1, Math.min(0.5, (to.height * 0.7) / side));

  // Thrown: across at one speed, up until gravity wins, then down into the
  // crate faster and faster, turning at the rate it left the hand with.
  const path = throwPath(dx, dy, 46 + Math.min(70, Math.abs(dx) * 0.12));
  const spin = Math.sign(dx || 1) * (24 + Math.min(40, Math.abs(dx) * 0.05));
  const flight = path.ms;
  const anim = ghost.animate(
    path.points.map(({ at, x, y }) => {
      // It gets smaller as a thing going away does: quickly at first.
      const size = 1 / (1 + (1 / end - 1) * at);
      const flop = Math.sin(at * Math.PI) * 38;
      return {
        offset: at,
        opacity: at > 0.94 ? 0 : 1,
        transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${size.toFixed(3)}) perspective(600px) rotateX(${flop.toFixed(1)}deg) rotate(${(spin * at).toFixed(1)}deg)`,
      };
    }),
    { duration: flight, easing: "linear", fill: "forwards" }
  );

  // In flight, the thunk waits for the arrival, where the crate gives under
  // it. Waiting is safe: lib/sfx resumed its AudioContext on
  // the click that started this flight. A finish that comes seconds later —
  // the tab was hidden mid-flight — is stale, and a late thunk would be about
  // nothing.
  // The second of grace is for a busy main thread: the add re-renders the
  // grid, which can hold the finish event back a few frames on a slow phone.
  const landsAt = performance.now() + flight;
  anim.addEventListener("finish", () => {
    if (performance.now() - landsAt < 1000) land();
  });

  const cleanup = () => ghost.remove();
  anim.addEventListener("finish", cleanup);
  anim.addEventListener("cancel", cleanup);
  // Belt and braces: a backgrounded tab can leave the animation unfinished,
  // and an orphaned fixed-position node would sit over the UI forever.
  window.setTimeout(cleanup, flight + 900);

  knock(target, 5, flight * 0.95);
}
