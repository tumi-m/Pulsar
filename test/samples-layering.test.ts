import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../tailwind.config";

/**
 * The samples feature was reported broken three times running, and the cause
 * was never the sample data — it was that the breakdown rendered UNDERNEATH the
 * panel that opened it.
 *
 * `SamplesExplorer` was `fixed inset-0` at z-57 and (since the opacity fix) a
 * genuinely opaque 98% background. `SamplePage` was z-56 and the explorer never
 * closed, so tapping a record on a phone painted the entire breakdown behind a
 * solid sheet: nothing appeared to happen at all.
 *
 * Two independent guards, because either alone would have prevented it:
 *   1. the breakdown must outrank every panel that can open it, and
 *   2. the explorer must stand down when it opens one.
 */

/** The z tokens, from the Tailwind config the classes compile with. */
const zIndex = (config.theme?.extend as { zIndex: Record<string, string> }).zIndex;
const Z = { panel: Number(zIndex.panel), modal: Number(zIndex.modal) };

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

/** Highest `z-[NN]` Tailwind class in a file. */
function maxZ(src: string): number {
  const hits = [...src.matchAll(/z-\[(\d+)\]/g)].map((m) => Number(m[1]));
    return hits.length ? Math.max(...hits) : -1;
}

describe("samples panel layering", () => {
  const explorer = read("components/SamplesExplorer.tsx");
  const breakdown = read("components/SamplePage.tsx");

  it("renders the breakdown above the explorer that opens it", () => {
    // The explorer is a shared panel (components/ui/Sheet), at z-panel; the
    // breakdown takes z-modal, the layer above it.
    expect(explorer).toContain("ResponsivePanel");
    expect(maxZ(explorer), "the explorer sets no z of its own").toBe(-1);
    expect(breakdown).toMatch(/className="[^"]*\bz-modal\b/);
    expect(Z.modal).toBeGreaterThan(Z.panel);
  });

  it("closes the explorer when it opens a breakdown", () => {
    // Left up, a full-screen opaque panel hides the breakdown under it. The
    // look-up calls this back whenever it opens one (test/sample-lookup.test.tsx).
    expect(explorer).toMatch(/useSampleLookup\(\(\) => setOpen\(false\)\)/);
  });

  it("never leaves a sample card with no way to reach the record", () => {
    // The old card rendered a disabled player and the text "No video found",
    // which was a dead end. Every card must offer a YouTube route out.
    expect(breakdown).toContain("youtubeSearchUrl");
    expect(
      breakdown.includes('className="text-[10px] text-ink/30">No video found'),
      "the bare 'No video found' dead end should be gone"
    ).toBe(false);
  });
});
