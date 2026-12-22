import { useMemo } from "react";
import { Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { CoverArt } from "./CoverArt";
import { ARTIST_SIZES, fitArtist, fitTitle, LABEL_TEXT_WIDTH, TITLE_LINE_HEIGHT } from "./fit";
import { accentFor, type NormalizedRecord } from "./props";
import { COLOR, COVER_LEFT, COVER_SIZE, COVER_TOP, FONT, SAFE_X, TITLE_TOP, WIDE } from "./tokens";

const DISC = 716;
/** How far the record comes out of its sleeve. */
const OUT = 176;

/**
 * One record. Its sleeve rises out of the dusk and hangs there, turning by a
 * degree or two; the record slides out of it, already spinning; its name comes
 * up underneath. Then it goes on up and over the top as the next one rises.
 * Every value is a function of the frame. Under reduced motion it fades in
 * already in place and fades out where it hangs, so records cross-fade.
 */
export function RecordCard({
  record,
  index,
  slot,
  reducedMotion = false,
}: {
  record: NormalizedRecord;
  index: number;
  /** Frames this record owns before the next one starts to rise. */
  slot: number;
  /** No travel, tilt or zoom: opacity only. */
  reducedMotion?: boolean;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const side = index % 2 === 0 ? 1 : -1;
  // Laid out once per record, not once per frame.
  // A sleeve the app printed has the title on it already, so the caption leads
  // with whose it is.
  const printed = !record.artworkUrl && !record.artworkFallbackUrl;
  const title = useMemo(() => fitTitle(printed ? record.artist : record.title), [printed, record.artist, record.title]);
  const artist = useMemo(
    () => fitArtist(printed ? (record.year ?? "") : record.year ? `${record.artist}, ${record.year}` : record.artist),
    [printed, record.artist, record.year]
  );
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const rise = interpolate(frame, [0, 0.8 * fps], [1, 0], { easing: Easing.bezier(0.19, 0.9, 0.3, 1), ...clamp });
  const leave = interpolate(frame, [slot - 0.04 * fps, slot + 0.34 * fps], [0, 1], { easing: Easing.bezier(0.5, 0, 0.9, 0.6), ...clamp });
  const slide = interpolate(frame, [0.24 * fps, 0.86 * fps], [0, 1], { easing: Easing.bezier(0.22, 1, 0.36, 1), ...clamp });
  const s = frame / fps;
  const words = (from: number) => ({
    opacity: interpolate(frame, [from * fps, (from + 0.24) * fps, slot - 0.1 * fps, slot + 0.1 * fps], [0, 1, 1, 0], clamp),
    translate: reducedMotion
      ? undefined
      : `0px ${(interpolate(frame, [from * fps, (from + 0.5) * fps], [34, 0], { easing: Easing.bezier(0.16, 1, 0.3, 1), ...clamp }) - leave * 40).toFixed(2)}px`,
  });
  const label = Math.round(DISC * 0.35);

  return (
    <>
      <div
        style={{
          position: "absolute",
          left: COVER_LEFT,
          top: COVER_TOP,
          width: COVER_SIZE,
          height: COVER_SIZE,
          ...(reducedMotion
            ? { opacity: interpolate(frame, [0, 0.25 * fps, slot, slot + 0.34 * fps], [0, 1, 1, 0], clamp) }
            : {
                translate: `${(rise * -60 * side).toFixed(2)}px ${(rise * 1700 - leave * 620 - s * 9).toFixed(2)}px`,
                rotate: `${((-1.6 + s * 1.5) * side + rise * 13 * side - leave * 9 * side).toFixed(3)}deg`,
                scale: (1 - rise * 0.24 - leave * 0.16).toFixed(4),
                opacity: interpolate(frame, [slot + 0.12 * fps, slot + 0.34 * fps], [1, 0], clamp),
              }),
        }}
      >
        {/* the record, coming out from behind its sleeve */}
        <div
          style={{
            position: "absolute",
            left: COVER_SIZE - DISC - 12,
            top: (COVER_SIZE - DISC) / 2,
            width: DISC,
            height: DISC,
            translate: reducedMotion ? undefined : `${(slide * OUT).toFixed(2)}px 0px`,
            marginLeft: reducedMotion ? OUT : 0,
          }}
        >
          <Img src={staticFile("cards/vinyl.webp")} style={{ position: "absolute", left: 0, top: 0, width: DISC, height: DISC, maxWidth: "none" }} />
          <div
            style={{
              position: "absolute",
              left: (DISC - label) / 2,
              top: (DISC - label) / 2,
              width: label,
              height: label,
              borderRadius: label / 2,
              backgroundColor: accentFor(record.artist),
              rotate: reducedMotion ? undefined : `${(s * 200).toFixed(2)}deg`,
            }}
          >
            {/* something on the label to see turning */}
            <div style={{ position: "absolute", left: label * 0.3, top: label * 0.2, width: label * 0.4, height: 7, borderRadius: 4, backgroundColor: COLOR.labelInkSoft }} />
            <div style={{ position: "absolute", left: label * 0.36, top: label * 0.28, width: label * 0.28, height: 5, borderRadius: 3, backgroundColor: COLOR.labelInkSoft }} />
            <div style={{ position: "absolute", left: label / 2 - 8, top: label / 2 - 8, width: 16, height: 16, borderRadius: 8, backgroundColor: COLOR.deck800 }} />
          </div>
        </div>
        <div style={{ position: "absolute", left: 0, top: 0, width: COVER_SIZE, height: COVER_SIZE, borderRadius: 14, backgroundColor: COLOR.deck700, boxShadow: "0 50px 80px rgba(21, 17, 46, 0.5)" }}>
          <CoverArt record={record} size={COVER_SIZE} radius={14} />
        </div>
      </div>

      <div
        style={{
          position: "absolute",
          left: SAFE_X - 6,
          top: TITLE_TOP,
          width: LABEL_TEXT_WIDTH + 12,
          color: COLOR.ink,
        }}
      >
        <div
          style={{
            fontFamily: WIDE,
            fontWeight: 300,
            fontSize: title.fontSize,
            lineHeight: TITLE_LINE_HEIGHT,
            letterSpacing: "-0.04em",
            // fitTitle has already sized and, if it must, cut the title (with an
            // ellipsis) to these lines: line-clamp and text-overflow are not
            // things the browser exporter draws. These styles must match
            // TITLE_FACE in fit.ts.
            overflowWrap: "anywhere",
            ...words(0.38),
          }}
        >
          {title.text}
        </div>
        <div style={{ marginTop: 18, marginLeft: 4, height: Math.ceil(ARTIST_SIZES[0] * 1.25), fontFamily: FONT, fontWeight: 500, fontSize: artist.fontSize, lineHeight: 1.25, whiteSpace: "nowrap", color: COLOR.inkSoft, ...words(0.46) }}>
          {artist.text}
        </div>
      </div>
    </>
  );
}
