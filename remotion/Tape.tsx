import { Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { reelAngle, reelPack, REEL_EMPTY, REEL_FULL } from "./props";
import { COLOR, HAND, TAPE } from "./tokens";

/** The photographs' scale: they are 10.2 cm across (scripts/motion/render-objects.mjs). */
const CM = TAPE.width / 10.2;
const cm = (n: number) => n * CM;
/** Where the label, its window and the hubs are on it, from the top left. */
const LABEL = { left: 0.55, top: 0.36, width: 9.1 };
const WINDOW = { left: 1.6, top: 1.865, width: 7, height: 2.2 };
const HUBS = [2.975, 7.225] as const;
const AXLE = 2.965;
const LINE = cm(1.08);

/** Long names are written smaller, before they run out of paper. */
const handSize = (text: string) => Math.round(cm(1.16) * Math.max(0.52, Math.min(1, 14 / Math.max(1, text.length))));

/**
 * The tape this crate is on, afloat in front of the big record, its name filled
 * in by hand: the cassette from the rest of the site, photographed without its
 * reels so they can be wound here. They go from left to right over the whole
 * video and coast to a stop at the end: the only progress bar there is. It
 * comes up out of the dusk at the start and bobs; under reduced motion it fades
 * in where it stays, and only the reels turn.
 */
export function Tape({ crateName, reducedMotion = false }: { crateName: string; reducedMotion?: boolean }) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const progress = Math.min(1, frame / Math.max(1, durationInFrames - 1));
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const arrive = interpolate(frame, [0, 1.1 * fps], [1, 0], { easing: Easing.bezier(0.16, 1, 0.3, 1), ...clamp });
  const s = frame / fps;
  const picture = (file: string) => staticFile(`cards/${file}.webp`);
  const size = handSize(crateName);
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
              translate: `0px ${(arrive * 460 + Math.sin(s * 1.15) * 9).toFixed(2)}px`,
              rotate: `${(-4 + Math.sin(s * 0.8 + 1) * 1.1 - arrive * 14).toFixed(3)}deg`,
            }),
      }}
    >
      {/* its shadow on the air: a box, because the exporter draws no other kind */}
      <div style={{ position: "absolute", left: 14, top: 16, right: 14, bottom: 12, borderRadius: 18, boxShadow: "0 40px 60px rgba(21, 17, 46, 0.55)" }} />
      <Img src={picture("tape-video")} style={{ position: "absolute", left: 0, top: 0, width: TAPE.width, height: TAPE.height, maxWidth: "none" }} />
      <div
        style={{
          position: "absolute",
          left: cm(WINDOW.left),
          top: cm(WINDOW.top),
          width: cm(WINDOW.width),
          height: cm(WINDOW.height),
          borderRadius: cm(WINDOW.height / 2),
          overflow: "hidden",
        }}
      >
        {(["supply", "takeup"] as const).map((r, i) => {
          // A full reel is 2.2 cm from its middle to its rim; an empty one is just past the hub.
          const wide = cm(4.5) * (0.62 + (0.38 * (reelPack(progress, r) - REEL_EMPTY)) / (REEL_FULL - REEL_EMPTY));
          return (
            <Img
              key={r}
              src={picture("pack")}
              style={{ position: "absolute", left: cm(HUBS[i] - WINDOW.left) - wide / 2, top: cm(AXLE - WINDOW.top) - wide / 2, width: wide, height: wide, maxWidth: "none" }}
            />
          );
        })}
      </div>
      {(["supply", "takeup"] as const).map((r, i) => (
        <Img
          key={r}
          data-reel
          src={picture("hub")}
          style={{
            position: "absolute",
            left: cm(HUBS[i] - 1),
            top: cm(AXLE - 1),
            width: cm(2),
            height: cm(2),
            maxWidth: "none",
            rotate: `${reelAngle(frame, durationInFrames, fps, r)}deg`,
          }}
        />
      ))}
      <Img src={picture("pane")} style={{ position: "absolute", left: cm(WINDOW.left), top: cm(WINDOW.top), width: cm(WINDOW.width), height: cm(WINDOW.height), maxWidth: "none" }} />
      <div
        style={{
          position: "absolute",
          left: cm(LABEL.left + 1.42),
          top: cm(LABEL.top) + LINE - size * 1.02,
          width: cm(LABEL.width - 1.76),
          height: Math.round(size * 1.3),
          fontFamily: HAND,
          fontWeight: 400,
          fontSize: size,
          lineHeight: `${Math.round(size * 1.24)}px`,
          whiteSpace: "nowrap",
          overflow: "hidden",
          color: COLOR.labelInk,
        }}
      >
        {crateName}
      </div>
    </div>
  );
}
