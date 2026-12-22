import { Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { RecapTimeline } from "./props";
import { recordIndexAt } from "./props";
import { COLOR, FONT, SAFE_X, WIDE } from "./tokens";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/**
 * The night it all floats in (scripts/motion/render-card-skies.mjs), coming
 * very slowly closer for as long as the video lasts. Held still under reduced
 * motion.
 */
export function Sky({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return (
    <Img
      src={staticFile("cards/sky-video.jpg")}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 1080,
        height: 1920,
        maxWidth: "none",
        transformOrigin: "50% 100%",
        scale: reducedMotion ? undefined : interpolate(frame, [0, durationInFrames], [1, 1.09]),
      }}
    />
  );
}

/** While the records go by: whose crate this is, and how far through it. */
export function Header({ crateName, timeline }: { crateName: string; timeline: RecapTimeline }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // It is still fading when the last record has gone: it stays on that one.
  const n = frame >= timeline.outroStart ? timeline.recordCount : Math.max(1, recordIndexAt(frame, timeline));
  // Once the intro's sleeves have gone past where it stands.
  const showAt = timeline.intro + 0.3 * fps;
  const hideAt = timeline.outroStart - 0.1 * fps;
  const opacity = interpolate(frame, [showAt, showAt + 0.4 * fps, hideAt, hideAt + 0.3 * fps], [0, 1, 1, 0], {
    ...clamp,
    easing: Easing.inOut(Easing.quad),
  });
  if (opacity === 0) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: SAFE_X,
        right: SAFE_X,
        top: 122,
        display: "flex",
        alignItems: "baseline",
        justifyContent: "space-between",
        gap: 30,
        opacity,
        color: COLOR.ink,
      }}
    >
      <div style={{ fontFamily: WIDE, fontWeight: 300, fontSize: 50, lineHeight: 1.2, letterSpacing: "-0.035em", whiteSpace: "nowrap" }}>
        {crateName.length > 24 ? `${crateName.slice(0, 23).trimEnd()}…` : crateName}
      </div>
      <div style={{ fontFamily: FONT, fontWeight: 500, fontSize: 36, lineHeight: 1.2, whiteSpace: "nowrap", color: COLOR.inkSoft }}>
        {n} of {timeline.recordCount}
      </div>
    </div>
  );
}
