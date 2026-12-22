import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { CoverArt } from "./CoverArt";
import type { NormalizedRecord } from "./props";
import { COLOR, FONT, RECAP_WIDTH, TAPE, WIDE } from "./tokens";

const GAP = 22;
/** The words under the wall, for centring the two together. */
const WORDS = 330;
/** The last record is still on its way out, seconds. */
const WAIT = 0.3;
/** The free band between the top safe area and the tape. */
const AREA_TOP = 120;

/**
 * The sign-off: the whole crate, gathered into a wall, each sleeve drifting in
 * from its own side; the crate's name; and where it was made. Under reduced
 * motion the covers and the words fade in at their final size and place.
 */
export function Outro({
  records,
  crateName,
  total,
  reducedMotion = false,
}: {
  records: NormalizedRecord[];
  crateName: string;
  total: number;
  /** No travel or zoom: opacity only. */
  reducedMotion?: boolean;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // A short crate gets bigger covers in one row; a full one a 4 × 3 wall.
  const n = records.length;
  const cols = n <= 3 ? Math.max(1, n) : n === 4 ? 2 : n <= 6 ? 3 : 4;
  const thumb = n === 4 ? 320 : n <= 6 ? 280 : 212;
  const rows = Math.ceil(records.length / cols);
  const wall = rows === 0 ? 0 : rows * (thumb + GAP) - GAP + 74;
  const top = Math.round(AREA_TOP + (TAPE.top - 60 - AREA_TOP - wall - WORDS) / 2);
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const words = (delay: number) => ({
    opacity: interpolate(frame, [delay * fps, (delay + 0.35) * fps], [0, 1], clamp),
    translate: reducedMotion
      ? undefined
      : `0px ${interpolate(frame, [delay * fps, (delay + 0.6) * fps], [34, 0], { easing: Easing.bezier(0.16, 1, 0.3, 1), ...clamp }).toFixed(2)}px`,
  });
  const long = crateName.length;

  return (
    <>
      {records.map((r, i) => {
        const row = Math.floor(i / cols);
        const inRow = Math.min(cols, records.length - row * cols);
        const rowWidth = inRow * thumb + (inRow - 1) * GAP;
        const left = (RECAP_WIDTH - rowWidth) / 2 + (i % cols) * (thumb + GAP);
        // The stagger shrinks as the wall grows, so twelve land as fast as four.
        const delay = WAIT + i * Math.min(0.07, 0.5 / Math.max(1, records.length));
        const come = interpolate(frame, [delay * fps, (delay + 0.75) * fps], [1, 0], { easing: Easing.bezier(0.16, 1, 0.3, 1), ...clamp });
        const from = left + thumb / 2 - RECAP_WIDTH / 2;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left,
              top: top + row * (thumb + GAP),
              width: thumb,
              height: thumb,
              borderRadius: 14,
              backgroundColor: COLOR.deck700,
              boxShadow: "0 20px 36px rgba(21, 17, 46, 0.42)",
              opacity: interpolate(frame, [delay * fps, (delay + 0.25) * fps], [0, 1], clamp),
              ...(reducedMotion
                ? null
                : {
                    translate: `${(from * come * 0.9).toFixed(2)}px ${(come * 260 + Math.sin((frame / fps) * 1.3 + i * 1.1) * 6).toFixed(2)}px`,
                    rotate: `${(come * (from >= 0 ? 16 : -16) + Math.sin(frame / fps + i * 2.1) * 0.7).toFixed(3)}deg`,
                    scale: (1 - come * 0.3).toFixed(4),
                  }),
            }}
          >
            <CoverArt record={r} size={thumb} radius={14} />
          </div>
        );
      })}
      <div style={{ position: "absolute", left: 60, right: 60, top: top + wall, display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", color: COLOR.ink }}>
        <div style={{ fontFamily: WIDE, fontWeight: 300, fontSize: long <= 13 ? 116 : long <= 26 ? 92 : 74, lineHeight: 1.05, letterSpacing: "-0.045em", overflowWrap: "anywhere", ...words(WAIT + 0.2) }}>
          {crateName}
        </div>
        <div style={{ marginTop: 22, fontFamily: FONT, fontWeight: 500, fontSize: 40, lineHeight: 1.25, color: COLOR.inkSoft, ...words(WAIT + 0.32) }}>
          {total > records.length ? `${records.length} of ${total} records, on Pulsar` : total === 0 ? "On Pulsar" : `${total} record${total === 1 ? "" : "s"}, on Pulsar`}
        </div>
      </div>
    </>
  );
}
