import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEMES } from "@/lib/theme";

/**
 * The sky behind every page. An earlier stage had four ambient layers moving on
 * scripts, and every frame of it was paid for while somebody scrolled. This one
 * may drift, and only like this: painted layers, moved by CSS transforms alone,
 * held still while the page scrolls, while a panel is open and while the tab is
 * hidden, and absent on /experience, which draws its own scene.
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
  it("is one decorative stage with two clouds and the stars", () => {
    const { container } = render(<Ambient />);
    const stage = container.querySelector(".sky");
    expect(stage).toHaveAttribute("aria-hidden", "true");
    expect(container.children).toHaveLength(1);
    expect([...stage!.children].map((el) => el.className)).toEqual(["sky-cloud sky-cloud-a", "sky-cloud sky-cloud-b", "sky-stars"]);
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
      expect(container.querySelector(".sky"), p).not.toBeNull();
      unmount();
    }
  });
});

describe("sky.css", () => {
  const css = stripComments(read("app/styles/sky.css"));

  it("has all five colours for every sky you can choose", () => {
    for (const { id } of THEMES) {
      const rule = css.match(new RegExp(`\\[data-sky="${id}"\\][^{]*\\{([^}]*)\\}`))?.[1] ?? "";
      for (const v of ["top", "mid", "low", "sun", "cool"]) expect(rule, `${id} --sky-${v}`).toMatch(new RegExp(`--sky-${v}:\\s*#[0-9a-f]{6}`));
    }
  });

  it("moves with transforms and nothing else", () => {
    const frames = [...css.matchAll(/@keyframes\s+(\w+)\s*\{((?:[^{}]*\{[^}]*\})*)/g)];
    expect(frames.length).toBeGreaterThan(0);
    for (const [, name, body] of frames)
      for (const [, prop] of body.matchAll(/[{;]\s*([a-z-]+)\s*:/g)) expect(prop, name).toBe("transform");
    expect(css).not.toMatch(/backdrop-filter|filter\s*:\s*blur/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.sky-cloud\s*\{\s*animation:\s*none/);
  });

  it("is plain CSS: no @layer (partials are imported after globals.css)", () => {
    expect(css).not.toMatch(/@layer/);
  });

  it("is a fixed, non-interactive layer under the content", () => {
    const rule = css.match(/\.sky\s*\{([^}]*)\}/)?.[1] ?? "";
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
      for (const loop of [".sky-cloud", ".lamp-live", ".skeleton", ".jcard-window"]) {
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
  it("ThemedBackground, ParticleField, FloatingObjects and Bubbles are deleted", () => {
    for (const f of ["ThemedBackground", "ParticleField", "FloatingObjects", "Bubbles"]) {
      expect(existsSync(join(ROOT, `components/${f}.tsx`)), f).toBe(false);
    }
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
    for (const child of ["<Navbar />", "<LazySidebar />", "<Main>", "<NowPlayingBar />", "<SyncBridge />", "<QuestEngine />"]) {
      expect(inside, child).toContain(child);
    }
  });

  it("imports the partials after globals.css, one each", () => {
    const imports = [...code.matchAll(/^import\s+"\.\/(.+?\.css)";/gm)].map((m) => m[1]);
    expect(imports).toEqual([
      "globals.css",
      "styles/sky.css",
      "styles/controls.css",
      "styles/grid.css",
      "styles/tiles.css",
      "styles/album.css",
      "styles/player.css",
      "styles/chrome.css",
      "styles/dock.css",
      "styles/search.css",
      "styles/selector.css",
    ]);
  });

  it("no partial uses @layer", () => {
    for (const name of ["sky", "controls", "grid", "tiles", "album", "player", "chrome", "dock", "search", "selector"])
      expect(stripComments(read(`app/styles/${name}.css`)), name).not.toMatch(/@layer/);
  });
});
