import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Ref } from "react";
import { render, fireEvent, screen } from "@testing-library/react";
import { Artwork } from "@/components/Artwork";
import { artCache, _resetArtCache } from "@/lib/artCache";

/**
 * Regression cover for the broken-glyph bug.
 *
 * `/api/artwork` answers a failed lookup with `502` and a JSON body. Many feed
 * records store that proxy URL as their own `artwork_url`, so the <img> finished
 * loading with `naturalWidth === 0`: `onError` never fired, `onLoad` did, the
 * fallback chain never advanced, and the tile rendered the browser's
 * broken-image icon plus oversized alt text instead of the designed letter
 * placeholder. A load event is not proof of an image.
 */

// next/image needs a Next runtime for its loader; the component's behaviour
// under test is the load/error handling, which is identical on a plain <img>.
// Like next/image, the stand-in hands its `ref` to the <img> it renders.
vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    onLoad,
    onError,
    className,
    ref,
  }: {
    src: string;
    alt: string;
    onLoad?: (e: { currentTarget: HTMLImageElement }) => void;
    onError?: () => void;
    className?: string;
    ref?: Ref<HTMLImageElement>;
  }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt={alt}
      className={className}
      data-testid="next-image"
      onLoad={onLoad}
      onError={onError}
    />
  ),
}));

/** jsdom never decodes, so both dimensions must be forced explicitly. */
function setDecodedSize(img: HTMLImageElement, w: number, h = w) {
  Object.defineProperty(img, "naturalWidth", { value: w, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: h, configurable: true });
}

const letterTile = () => screen.queryByText("F");

beforeEach(() => {
  vi.clearAllMocks();
  _resetArtCache();
});

describe("Artwork treats a zero-dimension load as a failure", () => {
  it("falls through to the letter tile when the proxy 'loads' nothing", () => {
    const onUnavailable = vi.fn();
    render(
      <Artwork
        src="/api/artwork?artist=Fontaines%20D.C.&title=Romance"
        artist="Fontaines D.C."
        title="Romance"
        onUnavailable={onUnavailable}
      />
    );

    const img = screen.getByAltText("Fontaines D.C. — Romance") as HTMLImageElement;
    setDecodedSize(img, 0);
    fireEvent.load(img);

    // The broken <img> must be gone, not merely faded — an element with
    // naturalWidth 0 still paints the browser's glyph and its alt text.
    expect(screen.queryByAltText("Fontaines D.C. — Romance")).toBeNull();
    expect(letterTile()).toBeInTheDocument();
    expect(onUnavailable).toHaveBeenCalled();
  });

  it("advances the remote URL to the proxy rather than showing nothing", () => {
    render(
      <Artwork src="https://cdn.example.com/cover.jpg" artist="Fontaines D.C." title="Romance" />
    );

    const img = screen.getByTestId("next-image") as HTMLImageElement;
    setDecodedSize(img, 0);
    fireEvent.load(img);

    // Stage 1: our own proxy gets a turn before the tile is given up on.
    const retried = screen.getByAltText("Fontaines D.C. — Romance") as HTMLImageElement;
    expect(retried.getAttribute("src")).toContain("/api/artwork?artist=Fontaines");
    expect(letterTile()).toBeNull();
  });

  it("still reveals artwork that genuinely decoded", () => {
    render(
      <Artwork src="https://cdn.example.com/cover.jpg" artist="Fontaines D.C." title="Romance" />
    );

    const img = screen.getByTestId("next-image") as HTMLImageElement;
    setDecodedSize(img, 640);
    fireEvent.load(img);

    expect(img.className).toContain("opacity-100");
    expect(letterTile()).toBeNull();
  });

  it("does not strand a tile on a half-decoded image", () => {
    // A width without a height is not something a browser can draw.
    render(<Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />);
    const img = screen.getByAltText("Fontaines D.C. — Romance") as HTMLImageElement;
    setDecodedSize(img, 640, 0);
    fireEvent.load(img);
    expect(letterTile()).toBeInTheDocument();
  });
});

describe("Artwork settles images that finished before hydration", () => {
  /**
   * The bug that actually shipped. 55 proxy <img> tags are server-rendered on
   * the home page; the browser fetches them while parsing the HTML, so a 502
   * fires `error` before React has attached a single handler. Every one of
   * those tiles stayed at stage 0 forever — no event, no fallback, a broken
   * glyph. The component has to interrogate the element on mount.
   */
  function completeAs(w: number) {
    const proto = window.HTMLImageElement.prototype;
    const spies = [
      vi.spyOn(proto, "complete", "get").mockReturnValue(true),
      vi.spyOn(proto, "naturalWidth", "get").mockReturnValue(w),
      vi.spyOn(proto, "naturalHeight", "get").mockReturnValue(w),
    ];
    return () => spies.forEach((s) => s.mockRestore());
  }

  it("falls back without ever receiving an event", () => {
    const restore = completeAs(0);
    try {
      const onUnavailable = vi.fn();
      render(
        <Artwork
          src="/api/artwork?artist=X&title=Y"
          artist="Fontaines D.C."
          title="Romance"
          onUnavailable={onUnavailable}
        />
      );
      // No fireEvent at all — this is the whole point.
      expect(letterTile()).toBeInTheDocument();
      expect(onUnavailable).toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("reveals a cover that finished early instead of leaving it invisible", () => {
    const restore = completeAs(640);
    try {
      render(<Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />);
      const img = screen.getByAltText("Fontaines D.C. — Romance");
      // Without the mount check this stays at opacity-0 behind the placeholder.
      expect(img.className).toContain("opacity-100");
      expect(letterTile()).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("Artwork draws an image that is already decoded at once", () => {
  /**
   * docs/redesign.md §4.3: a cover that is already there — complete when
   * React attaches to it, or a source this visit has decoded (lib/artCache) —
   * mounts at full opacity with no fade and no placeholder. Fading it up from
   * nothing again was a flash of grey for an image that was already drawn.
   */
  function completeAs(w: number) {
    const proto = window.HTMLImageElement.prototype;
    const spies = [
      vi.spyOn(proto, "complete", "get").mockReturnValue(true),
      vi.spyOn(proto, "naturalWidth", "get").mockReturnValue(w),
      vi.spyOn(proto, "naturalHeight", "get").mockReturnValue(w),
    ];
    return () => spies.forEach((s) => s.mockRestore());
  }
  const placeholder = (c: HTMLElement) => c.querySelector("[data-art-placeholder]");

  it("mounts a complete proxy image at opacity 1 with no transition", () => {
    const restore = completeAs(640);
    try {
      const { container } = render(
        <Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />
      );
      const img = screen.getByAltText("Fontaines D.C. — Romance");
      expect(img.className).toContain("opacity-100");
      expect(img.className).not.toMatch(/transition|duration-/);
      expect(placeholder(container)).toBeNull();
    } finally {
      restore();
    }
  });

  it("mounts a complete next/image cover at opacity 1 with no transition", () => {
    const restore = completeAs(640);
    try {
      const { container } = render(
        <Artwork src="https://cdn.example.com/cover.jpg" artist="Fontaines D.C." title="Romance" />
      );
      const img = screen.getByTestId("next-image");
      expect(img.className).toContain("opacity-100");
      expect(img.className).not.toMatch(/transition|duration-/);
      expect(placeholder(container)).toBeNull();
      // Decoding it is what makes it instant next time.
      expect(artCache.has("https://cdn.example.com/cover.jpg")).toBe(true);
    } finally {
      restore();
    }
  });

  it("skips the placeholder and the fade for a source the visit already decoded", () => {
    artCache.add("https://cdn.example.com/seen.jpg");
    // Not complete on this element (jsdom never loads): the cache alone decides.
    const { container } = render(
      <Artwork src="https://cdn.example.com/seen.jpg" artist="Fontaines D.C." title="Romance" />
    );
    const img = screen.getByTestId("next-image");
    expect(img.className).toContain("opacity-100");
    expect(img.className).not.toMatch(/transition|duration-/);
    expect(placeholder(container)).toBeNull();
  });

  it("fades a cover that decodes after mount, at DUR.base, and records it", () => {
    const { container } = render(
      <Artwork src="https://cdn.example.com/new.jpg" artist="Fontaines D.C." title="Romance" />
    );
    const img = screen.getByTestId("next-image") as HTMLImageElement;
    expect(img.className).toContain("opacity-0");
    expect(img.className).toContain("transition-opacity duration-base ease-out");
    expect(placeholder(container)).not.toBeNull();
    expect(artCache.has("https://cdn.example.com/new.jpg")).toBe(false);

    setDecodedSize(img, 640);
    fireEvent.load(img);
    expect(img.className).toContain("opacity-100");
    // It arrived while on screen, so it fades rather than snaps.
    expect(img.className).toContain("transition-opacity duration-base ease-out");
    expect(artCache.has("https://cdn.example.com/new.jpg")).toBe(true);
  });

  it("keeps an instantly drawn cover instant when its load event follows", () => {
    // next/image calls onLoad for an image that was complete at mount too.
    const restore = completeAs(640);
    try {
      render(<Artwork src="https://cdn.example.com/cover.jpg" artist="Fontaines D.C." title="Romance" />);
      const img = screen.getByTestId("next-image");
      fireEvent.load(img);
      expect(img.className).toContain("opacity-100");
      expect(img.className).not.toMatch(/transition/);
    } finally {
      restore();
    }
  });

  it("does not record a source that failed", () => {
    render(<Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />);
    const img = screen.getByAltText("Fontaines D.C. — Romance") as HTMLImageElement;
    setDecodedSize(img, 0);
    fireEvent.load(img);
    expect(artCache.has("/api/artwork?artist=X&title=Y")).toBe(false);
  });
});

describe("the placeholder", () => {
  it("is a static J-card: no animation, no sheen, no will-change", () => {
    const { container } = render(
      <Artwork src="https://cdn.example.com/slow.jpg" artist="Fontaines D.C." title="Romance" />
    );
    const ph = container.querySelector<HTMLElement>("[data-art-placeholder]");
    expect(ph).not.toBeNull();
    expect(ph!.className).not.toMatch(/animate|sheen|shimmer|pulse/);
    // Nothing inside it to animate either (the sheen used to be a child span).
    expect(ph!.children).toHaveLength(0);
    expect(ph!.style.willChange).toBe("");
    // The deck's own colours, as before (#12121c → #191926).
    expect(ph!.style.background).toMatch(/rgb\(18, 18, 28\)|#12121c/i);
    // Its only motion is the fade out under the cover, on the token.
    expect(ph!.className).toContain("transition-opacity duration-base ease-out");
    expect(ph).toHaveAttribute("aria-hidden");
  });

  it("is never drawn with the art-sheen class anywhere in the tree", () => {
    const { container } = render(
      <Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />
    );
    expect(container.querySelector(".art-sheen")).toBeNull();
    expect(container.querySelector("[class*='animate-']")).toBeNull();
  });
});

describe("Artwork starts the chain again for a new source", () => {
  it("drops the last record's fallback stage when src changes in place", () => {
    const { rerender } = render(
      <Artwork src="https://cdn.example.com/a.jpg" artist="Fontaines D.C." title="Romance" />
    );
    const first = screen.getByTestId("next-image") as HTMLImageElement;
    setDecodedSize(first, 0);
    fireEvent.load(first);
    // Fell back to the proxy for record A.
    expect(screen.queryByTestId("next-image")).toBeNull();

    // A surface that swaps its content in place (the album sheet) hands the
    // same <Artwork> record B: it must try B's own cover first.
    rerender(<Artwork src="https://cdn.example.com/b.jpg" artist="Jamie xx" title="In Waves" />);
    expect(screen.getByTestId("next-image").getAttribute("src")).toBe("https://cdn.example.com/b.jpg");
  });
});

describe("lib/artCache", () => {
  it("remembers what it is given and nothing else", () => {
    expect(artCache.has("a")).toBe(false);
    artCache.add("a");
    expect(artCache.has("a")).toBe(true);
    expect(artCache.has("b")).toBe(false);
    artCache.add("");
    expect(artCache.has("")).toBe(false);
  });
});

describe("Artwork keeps its existing error handling", () => {
  it("reports unavailable once the proxy itself errors", () => {
    const onUnavailable = vi.fn();
    render(
      <Artwork
        src="/api/artwork?artist=X&title=Y"
        artist="Fontaines D.C."
        title="Romance"
        onUnavailable={onUnavailable}
      />
    );
    fireEvent.error(screen.getByAltText("Fontaines D.C. — Romance"));
    expect(onUnavailable).toHaveBeenCalled();
    expect(letterTile()).toBeInTheDocument();
  });
});

describe("the J-card fallback", () => {
  it("renders as one labelled image, not as loose text", async () => {
    const { jcardAccent } = await import("@/components/Artwork");
    render(<Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />);
    fireEvent.error(screen.getByAltText("Fontaines D.C. — Romance"));
    const card = screen.getByRole("img", { name: "Fontaines D.C. — Romance" });
    expect(card).toHaveClass("jcard");
    // Its stripe is the artist's accent, taken from the palette.
    expect(card.style.getPropertyValue("--jcard-accent")).toBe(jcardAccent("fontaines d.c."));
  });

  it("keeps cq-unit sizing off the container element itself", async () => {
    // An element can't query its own size: cq units on `.jcard` resolve against
    // the viewport instead. The first version padded a 180px tile by 7% of the
    // screen height and the reels swelled to fill it. Sizing belongs on the
    // `.jcard-shell` inside the container.
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/app/globals.css`, "utf8");
    const rule = css.match(/\.jcard\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/container-type:\s*size/);
    expect(rule, "cq units on the container itself").not.toMatch(/cq[whib]|cqmin|cqmax/);
  });

  it("gives the same artist the same stripe, from the Walkman palette", async () => {
    const { jcardAccent } = await import("@/components/Artwork");
    const palette = ["#f2662c", "#4e86c7", "#ffce0a", "#7ed9ae", "#e23b2e"];
    expect(jcardAccent("peggy gou")).toBe(jcardAccent("peggy gou"));
    for (const a of ["a", "kendrick lamar", "jamie xx", "doechii", "charli xcx", ""])
      expect(palette).toContain(jcardAccent(a));
    // A handful of artists shouldn't all land on one colour.
    const spread = new Set(["kendrick lamar", "jamie xx", "doechii", "charli xcx", "peggy gou", "fontaines d.c."].map(jcardAccent));
    expect(spread.size).toBeGreaterThanOrEqual(3);
  });

  it("looks the cover up for a record saved without artwork, instead of crashing", () => {
    render(<Artwork src={undefined} artist="Fontaines D.C." title="Romance" />);
    expect(document.querySelector("img")?.getAttribute("src")).toBe("/api/artwork?artist=Fontaines%20D.C.&title=Romance");
  });
});
