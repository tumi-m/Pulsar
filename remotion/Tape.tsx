import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { Reel } from "./Reel";
import { reelAngle, reelPack } from "./props";
import { COLOR, HAND, TAPE } from "./tokens";

/** Long names are written smaller, before they run out of paper. */
const handSize = (text: string) => Math.round(66 * Math.max(0.6, Math.min(1, 17 / Math.max(1, text.length))));

/**
 * The tape this crate is on, afloat in front of the big record, its name filled
 * in by hand. Its reels wind from left to right over the whole video and coast
 * to a stop at the end: the only progress bar there is. It comes up out of the
 * dusk at the start and bobs; under reduced motion it fades in where it stays,
 * and only the reels turn.
 *
 * Plain boxes with one linear gradient each, because that is what the browser
 * exporter draws.
 */
export function Tape({ crateName, reducedMotion = false }: { crateName: string; reducedMotion?: boolean }) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const progress = Math.min(1, frame / Math.max(1, durationInFrames - 1));
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const arrive = interpolate(frame, [0, 1.1 * fps], [1, 0], { easing: Easing.bezier(0.16, 1, 0.3, 1), ...clamp });
  const s = frame / fps;
  const window = { w: 344, h: 116 };
  const reels = { supply: { size: 172, at: 74 }, takeup: { size: 172, at: window.w - 74 } } as const;
  return (
    <div
      style={{
        position: "absolute",
        left: TAPE.left,
        top: TAPE.top,
        width: TAPE.width,
        height: TAPE.height,
        ...(reducedMotion
          ? { opacity: interpolate(frame, [0, 0.4 * fps], [0, 1], clamp) }
          : {
              translate: `0px ${(arrive * 420 + Math.sin(s * 1.15) * 9).toFixed(2)}px`,
              rotate: `${(-4 + Math.sin(s * 0.8 + 1) * 1.1 - arrive * 14).toFixed(3)}deg`,
            }),
        boxSizing: "border-box",
        borderRadius: 28,
        backgroundColor: COLOR.sony,
        backgroundImage: "linear-gradient(165deg, #ffcdb8 0%, #ffab8f 34%, #e88a74 100%)",
        boxShadow: "0 44px 70px rgba(21, 17, 46, 0.5)",
      }}
    >
      {/* the paper */}
      <div
        style={{
          position: "absolute",
          left: 24,
          top: 22,
          width: TAPE.width - 48,
          height: 264,
          borderRadius: 16,
          overflow: "hidden",
          backgroundColor: COLOR.cream,
          backgroundImage: `linear-gradient(180deg, ${COLOR.cream} 0%, ${COLOR.creamBottom} 100%)`,
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 28,
            top: 10,
            width: TAPE.width - 104,
            height: 70,
            fontFamily: HAND,
            fontWeight: 400,
            fontSize: handSize(crateName),
            lineHeight: "72px",
            whiteSpace: "nowrap",
            overflow: "hidden",
            color: COLOR.labelInk,
          }}
        >
          {crateName}
        </div>
        <div style={{ position: "absolute", left: 28, top: 80, width: TAPE.width - 104, height: 3, backgroundColor: COLOR.rule }} />
        {[COLOR.vu, COLOR.sony, COLOR.sport].map((c, i) => (
          <div key={c} style={{ position: "absolute", left: 0, top: 226 + i * 13, width: TAPE.width - 48, height: 13, backgroundColor: c }} />
        ))}
        {/* the window, with the reels behind it */}
        <div
          style={{
            position: "absolute",
            left: (TAPE.width - 48 - window.w) / 2,
            top: 97,
            width: window.w,
            height: window.h,
            borderRadius: window.h / 2,
            overflow: "hidden",
            backgroundColor: COLOR.deck800,
          }}
        >
          {(["supply", "takeup"] as const).map((r) => (
            <Reel
              key={r}
              size={reels[r].size}
              pack={reelPack(progress, r)}
              angle={reelAngle(frame, durationInFrames, fps, r)}
              style={{ left: reels[r].at - reels[r].size / 2, top: (window.h - reels[r].size) / 2 }}
            />
          ))}
        </div>
      </div>
      {/* the foot of the shell, where the heads go in */}
      <div style={{ position: "absolute", left: 104, bottom: 0, width: TAPE.width - 208, height: 46, borderTopLeftRadius: 16, borderTopRightRadius: 16, backgroundColor: "rgba(21, 17, 46, 0.12)" }} />
      {[
        [26, 26],
        [TAPE.width - 40, 26],
        [26, TAPE.height - 38],
        [TAPE.width - 40, TAPE.height - 38],
      ]
        .slice(2)
        .map(([left, top]) => (
          <div key={`${left}${top}`} style={{ position: "absolute", left, top, width: 14, height: 14, borderRadius: 7, backgroundColor: "rgba(21, 17, 46, 0.34)" }} />
        ))}
    </div>
  );
}
