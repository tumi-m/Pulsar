import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEMES } from "@/lib/theme";

/**
 * The calm stage (docs/redesign.md §4.2). Four ambient layers used to move
 * behind content nobody was looking at — a pulsing glow, a canvas particle
 * field on a rAF loop, seven Motion loops writing inline styles every frame
 * and sixteen CSS bubbles — and every frame of it was paid for while the
 * visitor scrolled. One static <Ambient/> replaces them. These pin "static":
 * no canvas, no loop, nothing that animates, and nothing at all on
 * /experience, which draws its own scene.
 */

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { Ambient } from "@/components/Ambient";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

beforeEach(() => {
  pathname = "/";
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("<Ambient/>", () => {
  it("is one fixed, decorative layer: the theme's wash, a glow and the star dots", () => {
    const { container } = render(<Ambient />);
    const stage = container.querySelector(".ambient");
    expect(stage).not.toBeNull();
    expect(stage).toHaveAttribute("aria-hidden", "true");
    expect(container.children).toHaveLength(1);
    const layers = [...stage!.children].map((el) => el.className);
    expect(layers).toEqual([
      "ambient-layer ambient-wash",
      "ambient-layer ambient-glow",
      "ambient-layer ambient-stars",
    ]);
  });

  it("paints the active theme's gradient, and follows a theme change", () => {
    const { container } = render(<Ambient />);
    const wash = container.querySelector<HTMLElement>(".ambient-wash")!;
    expect(wash.style.background).not.toBe("");
    const before = wash.style.background;
    const other = THEMES.find((t) => t.bg !== THEMES[0].bg);
    expect(other, "a second theme with a different wash").toBeDefined();
    act(() => {
      window.dispatchEvent(new CustomEvent("pulsar-theme-change", { detail: other!.id }));
    });
    expect(wash.style.background).not.toBe(before);
  });

  it("has no canvas, no animation class and no inline transition", () => {
    const { container } = render(<Ambient />);
    expect(container.querySelector("canvas")).toBeNull();
    for (const el of container.querySelectorAll("*")) {
      expect(el.getAttribute("class") ?? "", el.outerHTML).not.toMatch(/\banimate-|\btransition/);
      const style = (el as HTMLElement).style;
      expect(style.animation, el.outerHTML).toBe("");
      expect(style.transition, el.outerHTML).toBe("");
    }
  });

  it("runs no JS loop: no animation frame requested while mounted", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout", "setInterval"] });
    try {
      const raf = vi.spyOn(window, "requestAnimationFrame");
      const interval = vi.spyOn(window, "setInterval");
      const { unmount } = render(<Ambient />);
      vi.advanceTimersByTime(2000);
      expect(raf).not.toHaveBeenCalled();
      expect(interval).not.toHaveBeenCalled();
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders nothing on /experience, which draws its own scene", () => {
    for (const p of ["/experience", "/experience/anything"]) {
      pathname = p;
      const { container, unmount } = render(<Ambient />);
      expect(container.innerHTML, p).toBe("");
      unmount();
    }
    // …and only there.
    for (const p of ["/", "/samples", "/experiences"]) {
      pathname = p;
      const { container, unmount } = render(<Ambient />);
      expect(container.querySelector(".ambient"), p).not.toBeNull();
      unmount();
    }
  });
});

describe("ambient.css", () => {
  const css = stripComments(read("app/styles/ambient.css"));

  it("animates nothing itself", () => {
    expect(css).not.toMatch(/@keyframes/);
    expect(css).not.toMatch(/(^|[\s;{])animation(-name)?\s*:/);
    expect(css).not.toMatch(/(^|[\s;{])transition\s*:/);
    expect(css).not.toMatch(/will-change/);
    expect(css).not.toMatch(/backdrop-filter|filter\s*:\s*blur/);
  });

  it("is plain CSS: no @layer (partials are imported after globals.css)", () => {
    expect(css).not.toMatch(/@layer/);
  });

  it("is a fixed, non-interactive layer under the content", () => {
    const rule = css.match(/\.ambient\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/position:\s*fixed/);
    expect(rule).toMatch(/pointer-events:\s*none/);
    expect(rule).toMatch(/z-index:\s*0/);
  });

  it("pauses the loops that survive while the page is hidden, scrolling or under an overlay", () => {
    for (const flag of ["data-hidden", "data-scrolling", "data-overlay"]) {
      const rules = [...css.matchAll(new RegExp(`html\\[${flag}\\][^{]*\\{([^}]*)\\}`, "g"))];
      expect(rules.length, flag).toBeGreaterThan(0);
      for (const r of rules) expect(r[1], flag).toMatch(/animation-play-state:\s*paused/);
    }
    // The ambient loops still defined in globals.css are on both lists.
    for (const flag of ["data-scrolling", "data-overlay"]) {
      const selectors = [...css.matchAll(new RegExp(`(html\\[${flag}\\][^{]*)\\{`, "g"))].map((m) => m[1]).join(" ");
      for (const loop of [".lamp-live", ".skeleton", ".jcard-window"]) {
        expect(selectors, `${flag} ${loop}`).toContain(loop);
      }
    }
  });

  it("leaves loading indicators running while scrolling or under an overlay", () => {
    // A spinner is feedback, not decoration. The transport stays in view
    // beside every panel (lg panels have no scrim), so a paused Loader2 on its
    // Play key froze for the whole preview lookup and read as a hang; the
    // grid's "Loading more" ping froze during the scroll that revealed it.
    for (const flag of ["data-scrolling", "data-overlay"]) {
      const selectors = [...css.matchAll(new RegExp(`(html\\[${flag}\\][^{]*)\\{`, "g"))].map((m) => m[1]).join(" ");
      for (const indicator of [".animate-spin", ".animate-ping"]) {
        expect(selectors, `${flag} ${indicator}`).not.toContain(indicator);
      }
    }
  });

  it("every infinite loop left in globals.css is one the pause rules name", () => {
    const globals = stripComments(read("app/globals.css"));
    const infinite = [...globals.matchAll(/([^{}]+)\{[^}]*animation:[^;]*infinite[^}]*\}/g)].map((m) => m[1].trim());
    expect(infinite.length).toBeGreaterThan(0);
    for (const sel of infinite) {
      const named = [".skeleton", ".jcard-window", ".lamp-live"].some((n) => sel.includes(n));
      expect(named, sel).toBe(true);
    }
  });
});

describe("the stage it replaced is gone", () => {
  it("ParticleField, FloatingObjects and Bubbles are deleted", () => {
    for (const f of ["ParticleField", "FloatingObjects", "Bubbles"]) {
      expect(existsSync(join(ROOT, `components/${f}.tsx`)), f).toBe(false);
    }
  });

  it("ThemedBackground no longer breathes or cross-fades", () => {
    const src = stripComments(read("components/ThemedBackground.tsx"));
    expect(src).not.toMatch(/animate-pulse-glow/);
    expect(src).not.toMatch(/transition-|duration-/);
  });
});

describe("app/layout.tsx", () => {
  const layout = read("app/layout.tsx");
  const code = stripComments(layout);

  it("mounts <Ambient/> in place of the four ambient layers", () => {
    expect(code).toMatch(/<Ambient\s*\/>/);
    for (const old of ["ThemedBackground", "ParticleField", "FloatingObjects", "Bubbles"]) {
      expect(code, old).not.toMatch(new RegExp(`\\b${old}\\b`));
    }
  });

  it("wraps PlayerProvider's children in <MotionRoot>, keeping QuestEngine and SyncBridge", () => {
    const provider = code.slice(code.indexOf("<PlayerProvider>"), code.indexOf("</PlayerProvider>"));
    const inside = provider.slice(provider.indexOf("<MotionRoot>"), provider.indexOf("</MotionRoot>"));
    // Nothing but (JSX comments, now empty `{}`) between the provider and the root.
    expect(provider.replace(/\{\s*\}/g, "").replace(/^<PlayerProvider>\s*/, "")).toMatch(/^<MotionRoot>/);
    for (const child of ["<Navbar />", "<Sidebar />", '<main id="main"', "<NowPlayingBar />", "<SyncBridge />", "<QuestEngine />"]) {
      expect(inside, child).toContain(child);
    }
  });

  it("imports the eight partials after globals.css, one each", () => {
    const imports = [...code.matchAll(/^import\s+"\.\/(.+?\.css)";/gm)].map((m) => m[1]);
    expect(imports).toEqual([
      "globals.css",
      "styles/ambient.css",
      "styles/grid.css",
      "styles/tiles.css",
      "styles/album.css",
      "styles/player.css",
      "styles/chrome.css",
      "styles/dock.css",
      "styles/search.css",
    ]);
  });

  it("each partial exists, names its owner and uses no @layer", () => {
    for (const name of ["ambient", "grid", "tiles", "album", "player", "chrome", "dock", "search"]) {
      const src = read(`app/styles/${name}.css`);
      expect(src, name).toMatch(/Owner:\s*W\d-[0-9A-Z]+/);
      expect(stripComments(src), name).not.toMatch(/@layer/);
    }
  });
});
