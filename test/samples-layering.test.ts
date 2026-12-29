import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../tailwind.config";

/**
 * The samples feature was reported broken three times running, and the cause
 * was never the sample data — it was that the breakdown rendered UNDERNEATH the
 * panel that opened it.
 *
 * There was a samples panel then, `fixed inset-0` at z-57 with a solid
 * background. `SamplePage` was z-56 and the panel never closed, so tapping a
 * record on a phone painted the entire breakdown behind a solid sheet: nothing
 * appeared to happen at all. The panel has gone (/samples does all it did), but
 * a record's own panel opens a breakdown too, so the breakdown must outrank
 * every panel that can.
 */

/** The z tokens, from the Tailwind config the classes compile with. */
const zIndex = (config.theme?.extend as { zIndex: Record<string, string> }).zIndex;
const Z = { panel: Number(zIndex.panel), modal: Number(zIndex.modal) };

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("samples panel layering", () => {
  const breakdown = read("components/SamplePage.tsx");

  it("renders the breakdown above the panel that opens it", () => {
    // A record is a shared panel (components/ui/Sheet), at z-panel; the
    // breakdown takes z-modal, the layer above it.
    expect(breakdown).toMatch(/className="[^"]*\bz-modal\b/);
    expect(Z.modal).toBeGreaterThan(Z.panel);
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
