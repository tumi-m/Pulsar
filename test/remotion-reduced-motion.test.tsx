import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Thumbnail } from "@remotion/player";
import { CrateRecap } from "@/remotion/CrateRecap";
import { recapDurationInFrames, recapPosterFrame, type CrateRecapProps } from "@/remotion/props";
import { RECAP_FPS, RECAP_HEIGHT, RECAP_WIDTH, TAPE } from "@/remotion/tokens";

/**
 * The Crate Recap's reduced-motion form, checked on the rendered composition:
 * the Player in the Video sheet passes reducedMotion under
 * prefers-reduced-motion, and then nothing may travel, tilt or zoom at any
 * frame: entrances and exits are opacity only. The tape's reels may turn in
 * place, because it is playing.
 */

const records = [
  { title: "GNX", artist: "Kendrick Lamar", year: "2024" },
  { title: "Brat", artist: "Charli xcx", year: "2024" },
  { title: "Blonde", artist: "Frank Ocean", year: "2016" },
];
const duration = recapDurationInFrames(records.length, RECAP_FPS);

function renderAt(props: CrateRecapProps, frame: number) {
  const view = render(
    <Thumbnail
      component={CrateRecap}
      inputProps={props}
      frameToDisplay={frame}
      durationInFrames={duration}
      compositionWidth={RECAP_WIDTH}
      compositionHeight={RECAP_HEIGHT}
      fps={RECAP_FPS}
      style={{ width: 270, height: 480 }}
    />
  );
  const root = view.container.querySelector<HTMLElement>(".__remotion-player > div");
  if (!root) throw new Error("composition did not render");
  return { root, unmount: view.unmount };
}

/**
 * A premounted Sequence: mounted a second early, frozen at its first frame and
 * hidden (by the Player with opacity 0 + pointer-events none, elsewhere with
 * display: none).
 */
const isPremounted = (el: HTMLElement) =>
  el.style.display === "none" || (el.style.opacity === "0" && el.style.pointerEvents === "none");
const unseen = (el: HTMLElement, root: HTMLElement) => {
  for (let up: HTMLElement | null = el; up && up !== root; up = up.parentElement) if (isPremounted(up)) return true;
  return false;
};
const isTape = (el: HTMLElement) => el.style.top === `${TAPE.top}px`;
/** The tape's window: its reels turn whatever the setting, because it is playing. */
const inWindow = (el: HTMLElement) => Boolean(el.parentElement?.closest<HTMLElement>("div[style*='width: 344px']"));

/** Where everything on screen is, how it is turned and how big: one line per element that says so. */
function poses(root: HTMLElement) {
  const out = new Map<string, string>();
  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    if (inWindow(el) || unseen(el, root)) continue;
    const s = el.style;
    const at = [s.left, s.top, s.width, s.height, el.tagName, el.textContent].join("|");
    out.set(at, [s.translate, s.rotate, s.scale, s.transform].join("|"));
  }
  return out;
}

describe("Crate Recap reduced-motion form", () => {
  it("moves, turns and grows nothing at any frame", () => {
    const props = { crateName: "Road Trip", records, reducedMotion: true };
    const seen = new Map<string, string>();
    for (let frame = 0; frame < duration; frame += 3) {
      const { root, unmount } = renderAt(props, frame);
      for (const [el, pose] of poses(root)) {
        if (!seen.has(el)) seen.set(el, pose);
        expect([frame, el, pose]).toEqual([frame, el, seen.get(el)]);
      }
      unmount();
    }
    expect(seen.size).toBeGreaterThan(20);
  }, 30_000);

  it("is a real difference: the full form has the sleeves adrift", () => {
    const props = { crateName: "Road Trip", records };
    const at = (frame: number) => {
      const { root, unmount } = renderAt(props, frame);
      const found = poses(root);
      unmount();
      return found;
    };
    const [a, b] = [at(20), at(26)];
    const moved = [...a].filter(([el, pose]) => b.has(el) && b.get(el) !== pose);
    expect(moved.length).toBeGreaterThan(4);
  });

  it("has the crate's name and the tape in place at the poster frame, in both forms", () => {
    const poster = recapPosterFrame(RECAP_FPS);
    for (const reducedMotion of [true, false]) {
      const { root, unmount } = renderAt({ crateName: "Road Trip", records, reducedMotion }, poster);
      expect(root.textContent).toContain("Road Trip");
      expect(root.textContent).toContain("3 records");
      const tape = [...root.querySelectorAll<HTMLElement>("div")].find(isTape);
      expect(tape).toBeTruthy();
      expect(tape!.textContent).toContain("Road Trip");
      expect(tape!.style.opacity || "1").toBe("1");
      unmount();
    }
  });
});
