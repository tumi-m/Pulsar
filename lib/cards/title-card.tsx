/** @jsxRuntime automatic @jsxImportSource react */
// The pragma pins the automatic JSX runtime: tsconfig says "preserve" (Next
// compiles JSX itself), and tsx would otherwise fall back to React.createElement
// with no React in scope when scripts/motion/build-cards.tsx imports this.
import { renderSvg, type Fix } from "./render";
import { handSize } from "./crate-card";
import { cardSky, cardTape } from "./sky";
import { CARD_LIMITS, clip } from "./text";
import { CARD_COLOR as C, CARD_FONT, cardAccentIndex } from "./theme";

/**
 * The release title card: 1920×1080, a still for the head or tail of a video.
 *
 * Type on the left, held well inside the title-safe area (text 120px+ from
 * every edge, so nothing is lost to a player's overscan or a platform's UI
 * chrome); on the right, the record on a cassette, afloat over the same night
 * as everything else, its label filled in by hand and its plastic in the colour
 * the record has in the app.
 *
 * "intro" opens on what's coming; "outro" closes on where to find it.
 */

export const TITLE_CARD_SIZE = { width: 1920, height: 1080 } as const;

export interface TitleCardInput {
  title: string;
  artist: string;
  /** Small line under the artist: label, year, format. */
  meta?: string;
  /** Overrides the default line above the title. */
  eyebrow?: string;
  variant?: "intro" | "outro";
}

const SAFE = 120;
const TEXT_W = 960;

function titleSize(title: string): number {
  const n = title.length;
  return n <= 9 ? 188 : n <= 16 ? 148 : n <= 34 ? 112 : 88;
}

const oneLine = { display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

/** The photograph's size here, and how many pixels a centimetre of it is. */
const TAPE = { width: 680, height: 440, cm: 680 / 10.2 };

/** The site's cassette (scripts/motion/render-objects.mjs) in the record's colour, written on. */
function Tape({ title, artist, photo }: { title: string; artist: string; photo: string }) {
  const { cm } = TAPE;
  const left = 1.97 * cm;
  const width = 7.3 * cm;
  const size = handSize(title, 1.05 * cm, width);
  return (
    <div style={{ display: "flex", position: "relative", width: TAPE.width, height: TAPE.height, transform: "rotate(-6deg)" }}>
      {/* The shadow it throws on the air. Satori cuts a wide box-shadow off square. */}
      <div style={{ position: "absolute", left: -90, top: 60, width: TAPE.width + 180, height: TAPE.height + 60, backgroundImage: "radial-gradient(ellipse at 50% 50%, rgba(21, 17, 46, 0.72) 0%, rgba(21, 17, 46, 0.6) 48%, rgba(21, 17, 46, 0) 70%)" }} />
      <img src={photo} width={TAPE.width} height={TAPE.height} style={{ position: "absolute", left: 0, top: 0 }} />
      <div style={{ ...oneLine, position: "absolute", left, top: 1.44 * cm - size * 1.04, width, fontFamily: CARD_FONT.hand, fontSize: size, lineHeight: 1.24, color: C.labelInk }}>{title}</div>
      {artist ? <div style={{ ...oneLine, position: "absolute", left, top: 1.5 * cm, width: width * 0.8, fontFamily: CARD_FONT.sans, fontSize: 17, lineHeight: 1.2, color: C.labelInkSoft }}>{artist}</div> : null}
    </div>
  );
}

function TitleCard({ title, artist, meta, eyebrow, photo, sky }: Required<TitleCardInput> & { photo: string; sky: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        width: TITLE_CARD_SIZE.width,
        height: TITLE_CARD_SIZE.height,
        boxSizing: "border-box",
        padding: `0 ${SAFE}px 90px`,
        backgroundColor: C.deck900,
        backgroundImage: `url(${sky})`,
        backgroundSize: "100% 100%",
        fontFamily: CARD_FONT.sans,
        color: C.ink,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", width: TEXT_W }}>
        <div style={{ display: "flex", fontSize: 32, color: "rgba(246, 241, 255, 0.86)" }}>{eyebrow}</div>
        <div
          style={{
            display: "block",
            marginTop: 22,
            fontFamily: CARD_FONT.wide,
            fontSize: titleSize(title),
            lineHeight: 1.02,
            letterSpacing: "-0.045em",
            lineClamp: 2,
            wordBreak: "break-word",
          }}
        >
          {title}
        </div>
        <div style={{ ...oneLine, marginTop: 26, fontSize: 48 }}>{artist}</div>
        {meta ? <div style={{ ...oneLine, marginTop: 14, fontSize: 28, color: "rgba(246, 241, 255, 0.8)" }}>{meta}</div> : null}
      </div>
      <div style={{ display: "flex", flexGrow: 1, justifyContent: "flex-end" }}>
        <Tape title={title} artist={artist} photo={photo} />
      </div>
    </div>
  );
}

export function normalizeTitle(input: TitleCardInput): Required<TitleCardInput> {
  const variant = input.variant === "outro" ? "outro" : "intro";
  return {
    title: clip(input.title, CARD_LIMITS.title) || "Untitled",
    artist: clip(input.artist, CARD_LIMITS.artist),
    meta: clip(input.meta, CARD_LIMITS.meta),
    eyebrow: clip(input.eyebrow, CARD_LIMITS.eyebrow) || (variant === "outro" ? "Now on Pulsar" : "New release"),
    variant,
  };
}

export async function renderTitleCard(input: TitleCardInput): Promise<string> {
  const card = normalizeTitle(input);
  // Seeded by the artist as written, not as drawn: fix() may have dashed it.
  const [sky, photo] = await Promise.all([cardSky("title"), cardTape(cardAccentIndex(card.artist))]);
  return renderSvg(
    (fix: Fix) => (
      <TitleCard
        title={fix(card.title)}
        artist={fix(card.artist)}
        meta={fix(card.meta)}
        eyebrow={fix(card.eyebrow)}
        variant={card.variant}
        photo={photo}
        sky={sky}
      />
    ),
    TITLE_CARD_SIZE,
  );
}
