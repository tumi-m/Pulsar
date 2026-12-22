import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Ref } from "react";
import { cleanup, render, fireEvent, screen } from "@testing-library/react";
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

/** The printed sleeve the chain ends on. */
const printedSleeve = () => document.querySelector(".sleeve");

beforeEach(() => {
  vi.clearAllMocks();
  _resetArtCache();
});

describe("Artwork treats a zero-dimension load as a failure", () => {
  it("falls through to the printed sleeve when the proxy 'loads' nothing", () => {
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
    expect(printedSleeve()).toBeInTheDocument();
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
    expect(printedSleeve()).toBeNull();
  });

  it("still reveals artwork that genuinely decoded", () => {
    render(
      <Artwork src="https://cdn.example.com/cover.jpg" artist="Fontaines D.C." title="Romance" />
    );

    const img = screen.getByTestId("next-image") as HTMLImageElement;
    setDecodedSize(img, 640);
    fireEvent.load(img);

    expect(img.className).toContain("opacity-100");
    expect(printedSleeve()).toBeNull();
  });

  it("does not strand a tile on a half-decoded image", () => {
    // A width without a height is not something a browser can draw.
    render(<Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />);
    const img = screen.getByAltText("Fontaines D.C. — Romance") as HTMLImageElement;
    setDecodedSize(img, 640, 0);
    fireEvent.load(img);
    expect(printedSleeve()).toBeInTheDocument();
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
      expect(printedSleeve()).toBeInTheDocument();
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
      expect(printedSleeve()).toBeNull();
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
    expect(ph!).toHaveClass("bg-deck-700");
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
    expect(printedSleeve()).toBeInTheDocument();
  });
});

describe("the printed sleeve", () => {
  it("renders as one labelled image, not as loose text", () => {
    render(<Artwork src="/api/artwork?artist=X&title=Y" artist="Fontaines D.C." title="Romance" />);
    fireEvent.error(screen.getByAltText("Fontaines D.C. — Romance"));
    const card = screen.getByRole("img", { name: "Fontaines D.C. — Romance" });
    expect(card).toHaveClass("sleeve");
    expect(card.querySelectorAll(":scope > *:not([aria-hidden])")).toHaveLength(0);
  });

  it("looks the cover up for a record saved without artwork, instead of crashing", () => {
    render(<Artwork src={undefined} artist="Fontaines D.C." title="Romance" />);
    expect(document.querySelector("img")?.getAttribute("src")).toBe("/api/artwork?artist=Fontaines%20D.C.&title=Romance");
  });
});

describe("a cover that isn't there", () => {
  beforeEach(() => _resetArtCache());
  const gone = (src: string) => {
    render(<Artwork src={src} artist="Nobody" title="Nothing" />);
    fireEvent.error(document.querySelector("img")!);
  };

  it("is asked for once a minute, not once per place it is shown", () => {
    vi.useFakeTimers();
    try {
      gone("https://i.scdn.co/image/none");
      fireEvent.error(document.querySelector("img")!); // the look-up by name
      expect(printedSleeve()).not.toBeNull();
      cleanup();
      render(<Artwork src="https://i.scdn.co/image/none" artist="Nobody" title="Nothing" />);
      expect(document.querySelector("img")).toBeNull();
      expect(printedSleeve()).not.toBeNull();
      cleanup();
      vi.advanceTimersByTime(61_000);
      render(<Artwork src="https://i.scdn.co/image/none" artist="Nobody" title="Nothing" />);
      expect(document.querySelector("img")?.getAttribute("src")).toBe("https://i.scdn.co/image/none");
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes straight to the look-up when only the stored address failed", () => {
    gone("https://i.scdn.co/image/none");
    cleanup();
    render(<Artwork src="https://i.scdn.co/image/none" artist="Nobody" title="Nothing" />);
    expect(document.querySelector("img")?.getAttribute("src")).toContain("/api/artwork?");
  });
});
