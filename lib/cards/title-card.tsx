/** @jsxRuntime automatic @jsxImportSource react */
// The pragma pins the automatic JSX runtime: tsconfig says "preserve" (Next
// compiles JSX itself), and tsx would otherwise fall back to React.createElement
// with no React in scope when scripts/motion/build-cards.tsx imports this.
import { renderSvg, type Fix } from "./render";
import { handSize } from "./crate-card";
import { cardSky } from "./sky";
import { CARD_LIMITS, clip } from "./text";
import { CARD_COLOR as C, CARD_FONT, cardAccent } from "./theme";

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

/** One reel: tape wound on a white hub with six teeth. */
function Reel({ wound }: { wound: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: wound, height: wound, borderRadius: wound, backgroundColor: "#6b4334", backgroundImage: "radial-gradient(circle at 50% 50%, #4a2c22 0%, #7d5140 60%, #5b3729 100%)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 74, height: 74, borderRadius: 74, backgroundColor: C.creamTop }}>
        <svg width="46" height="46" viewBox="0 0 46 46">
          <circle cx="23" cy="23" r="22" fill={C.deck700} />
          {[0, 60, 120, 180, 240, 300].map((a) => (
            <path key={a} d="M20.5 1h5v8h-5z" fill={C.creamTop} transform={`rotate(${a} 23 23)`} />
          ))}
        </svg>
      </div>
    </div>
  );
}

function Tape({ title, artist, accent }: { title: string; artist: string; accent: string }) {
  return (
    <div
      style={{
        display: "flex",
        width: 640,
        height: 410,
        boxSizing: "border-box",
        padding: 26,
        borderRadius: 30,
        transform: "rotate(-6deg)",
        backgroundColor: accent,
        backgroundImage: "linear-gradient(165deg, rgba(255, 255, 255, 0.4) 0%, rgba(255, 255, 255, 0) 30%, rgba(21, 17, 46, 0.22) 100%)",
        boxShadow: "0 50px 90px rgba(21, 17, 46, 0.5)",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 588, height: 318, borderRadius: 18, overflow: "hidden", backgroundColor: C.creamTop, backgroundImage: `linear-gradient(180deg, ${C.creamTop} 0%, ${C.creamBottom} 100%)` }}>
        <div style={{ display: "flex", flexDirection: "column", width: "100%", height: 116, boxSizing: "border-box", padding: "12px 34px 0" }}>
          <div style={{ ...oneLine, width: 520, borderBottom: `2px solid ${C.rule}`, fontFamily: CARD_FONT.hand, height: 66, fontSize: handSize(title, 60), lineHeight: 1.1, color: C.labelInk }}>{title}</div>
          <div style={{ ...oneLine, width: 520, marginTop: 4, fontFamily: CARD_FONT.sans, fontSize: 21, color: C.labelInkSoft }}>{artist || " "}</div>
        </div>
        {/* The window, with the two reels behind it. */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: 400, height: 128, boxSizing: "border-box", marginTop: 6, padding: "0 6px", borderRadius: 64, overflow: "hidden", backgroundColor: C.deck800 }}>
          <Reel wound={186} />
          <Reel wound={112} />
        </div>
        <div style={{ display: "flex", flexGrow: 1 }} />
        <div style={{ width: 588, height: 14, backgroundColor: accent }} />
        <div style={{ width: 588, height: 8 }} />
        <div style={{ width: 588, height: 14, backgroundColor: accent, opacity: 0.55 }} />
        <div style={{ width: 588, height: 10 }} />
      </div>
    </div>
  );
}

function TitleCard({ title, artist, meta, eyebrow, accent, sky }: Required<TitleCardInput> & { accent: string; sky: string }) {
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
        <Tape title={title} artist={artist} accent={accent} />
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
  const sky = await cardSky("title");
  return renderSvg(
    (fix: Fix) => (
      <TitleCard
        title={fix(card.title)}
        artist={fix(card.artist)}
        meta={fix(card.meta)}
        eyebrow={fix(card.eyebrow)}
        variant={card.variant}
        // From the artist before fix(), which may have dashed it: the J-card
        // keeps the stripe the record has in the app.
        accent={cardAccent(card.artist)}
        sky={sky}
      />
    ),
    TITLE_CARD_SIZE,
  );
}
