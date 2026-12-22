import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { CoverArt } from "./CoverArt";
import type { NormalizedRecord } from "./props";
import { COLOR, FONT, SAFE_X, WIDE } from "./tokens";

/** Where the first few sleeves hang around the name: left, top, size, tilt. */
const AROUND = [
  [70, 214, 236, -11],
  [770, 300, 200, 9],
  [-60, 1010, 250, 13],
  [842, 1010, 270, -10],
  [470, 1160, 176, 7],
] as const;

/**
 * The opening: the crate's name in the sky, and a few of its sleeves already
 * adrift around it. They part, outward and past the camera, as the first record
 * rises. Under reduced motion everything fades in and out where it hangs.
 */
export function Intro({
  crateName,
  records,
  total,
  exitAt,
  reducedMotion = false,
}: {
  crateName: string;
  records: readonly NormalizedRecord[];
  /** Records in the crate (more than the video shows when it is over the cap). */
  total: number;
  /** Local frame at which it starts to leave. */
  exitAt: number;
  /** No travel, tilt or zoom: opacity only. */
  reducedMotion?: boolean;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const n = crateName.length;
  const nameSize = n <= 8 ? 190 : n <= 13 ? 142 : n <= 26 ? 122 : 92;
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const leave = interpolate(frame, [exitAt, exitAt + 0.42 * fps], [0, 1], { easing: Easing.bezier(0.4, 0, 1, 1), ...clamp });
  const words = (from: number) => ({
    opacity: interpolate(frame, [from * fps, (from + 0.45) * fps, exitAt, exitAt + 0.3 * fps], [0, 1, 1, 0], clamp),
    translate: reducedMotion
      ? undefined
      : `0px ${(interpolate(frame, [from * fps, (from + 0.7) * fps], [36, 0], { easing: Easing.bezier(0.16, 1, 0.3, 1), ...clamp }) - leave * 90).toFixed(2)}px`,
  });
  return (
    <>
      {records.slice(0, AROUND.length).map((r, i) => {
        const [left, top, size, tilt] = AROUND[i];
        const from = 0.05 + i * 0.07;
        const near = interpolate(frame, [from * fps, (from + 0.9) * fps], [0, 1], { easing: Easing.bezier(0.16, 1, 0.3, 1), ...clamp });
        const s = frame / fps + i * 1.7;
        // Out from the middle of the frame, each its own way.
        const outX = left + size / 2 - 540;
        const outY = top + size / 2 - 760;
        const away = (1 - near) * 0.22 + leave * 0.55;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left,
              top,
              width: size,
              height: size,
              borderRadius: 16,
              backgroundColor: COLOR.deck700,
              boxShadow: "0 30px 50px rgba(21, 17, 46, 0.45)",
              opacity: near * (1 - leave),
              ...(reducedMotion
                ? null
                : {
                    translate: `${(outX * away).toFixed(2)}px ${(outY * away + Math.sin(s * 0.9) * 8).toFixed(2)}px`,
                    rotate: `${(tilt + Math.sin(s * 0.7) * 1.6 + (1 - near) * tilt * 0.8).toFixed(3)}deg`,
                    scale: (0.86 + near * 0.14 + leave * 0.35).toFixed(4),
                  }),
            }}
          >
            <CoverArt record={r} size={size} radius={16} />
          </div>
        );
      })}
      <div
        style={{
          position: "absolute",
          left: SAFE_X - 20,
          top: 560,
          width: 1080 - 2 * (SAFE_X - 20),
          height: 400,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          color: COLOR.ink,
        }}
      >
        <div style={{ fontFamily: WIDE, fontWeight: 300, fontSize: nameSize, lineHeight: 1.04, letterSpacing: "-0.045em", overflowWrap: "anywhere", ...words(0.15) }}>
          {crateName}
        </div>
        <div style={{ marginTop: 26, fontFamily: FONT, fontWeight: 500, fontSize: 44, lineHeight: 1.2, color: COLOR.inkSoft, ...words(0.35) }}>
          {total === 0 ? "Nothing in it yet" : `${total} record${total === 1 ? "" : "s"}`}
        </div>
      </div>
    </>
  );
}
