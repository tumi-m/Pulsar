/** @jsxRuntime automatic @jsxImportSource react */
// The pragma pins the automatic JSX runtime: tsconfig says "preserve" (Next
// compiles JSX itself), and tsx would otherwise fall back to React.createElement
// with no React in scope when scripts/motion/build-cards.tsx imports this.
import { renderSvg, type Fix } from "./render";
import { cardSky } from "./sky";
import { CARD_LIMITS, clip, recordCount } from "./text";
import { CARD_COLOR as C, CARD_FONT, cardAccent } from "./theme";

/**
 * The crate share card: 1080×1350 (4:5, the portrait size Instagram and most
 * feeds show uncropped).
 *
 * The site's own night, with the crate afloat over the record: a pile of
 * cassettes seen from the spine, each one's paper filled in by hand, in the
 * colour that record has in the app. The pile is slightly uneven on purpose:
 * tapes stacked by hand never line up, and a perfectly straight column reads
 * as a table.
 *
 * Satori lays this out with Yoga (flexbox only, no grid), so every element
 * with more than one child says display:flex explicitly.
 */

export const CRATE_CARD_SIZE = { width: 1080, height: 1350 } as const;

export interface CardRecord {
  title: string;
  artist: string;
}

export interface CrateCardInput {
  name: string;
  records: readonly CardRecord[];
  /** Records in the crate, when it holds more than the card can draw. */
  total?: number;
}

const PAD_X = 84;
const STACK_W = 800;
/** Height the pile may take; a full 8-tape pile uses all of it. */
const STACK_MAX_H = 700;
const STACK_GAP = 7;
const ARTIST_W = 250;

/** Fewer tapes, bigger tapes: a 2-record crate shouldn't be two slivers. */
function spineHeight(n: number): number {
  if (n <= 0) return 0;
  return Math.round(Math.min(132, (STACK_MAX_H - STACK_GAP * (n - 1)) / n));
}

/** Text fitting by length: a short crate name can be poster-sized. */
function nameSize(name: string): number {
  const n = name.length;
  return n <= 10 ? 138 : n <= 15 ? 108 : n <= 30 ? 92 : n <= 46 ? 74 : 62;
}

/** A long title is written smaller, down to half, before it runs out of paper. A letter of this hand is about 0.4 em. */
export const handSize = (title: string, most: number, room: number) => Math.round(Math.max(most * 0.5, Math.min(most, room / (0.4 * Math.max(1, title.length)))));

/** Hand-stacked: a few pixels and a fraction of a degree, never twice the same. */
const NUDGE = [
  { x: -14, r: -1.1 },
  { x: 16, r: 0.7 },
  { x: -4, r: -0.3 },
  { x: 22, r: 1 },
  { x: -18, r: -0.6 },
  { x: 8, r: 0.35 },
  { x: -10, r: -0.9 },
  { x: 12, r: 0.5 },
];

/** A tape as drawn: its text after the glyph fix, its stripe from before it. */
interface SpineRecord extends CardRecord {
  accent: string;
}

const oneLine = { display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

function Spine({ record, index, height }: { record: SpineRecord; index: number; height: number }) {
  const { accent } = record;
  const nudge = NUDGE[index % NUDGE.length];
  // What the name beside it leaves for the title.
  const artistW = record.artist ? Math.min(ARTIST_W, record.artist.length * 12) + 22 : 0;
  const room = STACK_W - 14 - 64 - 24 - 28 - artistW;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        width: STACK_W,
        height,
        marginTop: index === 0 ? 0 : STACK_GAP,
        boxSizing: "border-box",
        padding: 7,
        transform: `translateX(${nudge.x}px) rotate(${nudge.r}deg)`,
        borderRadius: 16,
        // The case: its plastic, lit along the top, and the shadow it throws
        // on the tape beneath.
        backgroundColor: accent,
        backgroundImage: "linear-gradient(180deg, rgba(255, 255, 255, 0.42) 0%, rgba(255, 255, 255, 0) 22%, rgba(21, 17, 46, 0) 70%, rgba(21, 17, 46, 0.3) 100%)",
        boxShadow: "0 14px 26px rgba(21, 17, 46, 0.42)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexGrow: 1,
          height: height - 14,
          boxSizing: "border-box",
          padding: "0 28px 0 0",
          borderRadius: 10,
          overflow: "hidden",
          backgroundColor: C.creamTop,
          backgroundImage: `linear-gradient(180deg, ${C.creamTop} 0%, ${C.creamBottom} 100%)`,
        }}
      >
        {/* The maker's stripe, with the tape's number on it. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 64,
            flexShrink: 0,
            height: height - 14,
            marginRight: 24,
            backgroundColor: accent,
            fontFamily: CARD_FONT.sans,
            fontSize: 24,
            color: C.labelInk,
          }}
        >
          {index + 1}
        </div>
        <div style={{ ...oneLine, flexShrink: 1, minWidth: 0, flexGrow: 1, fontFamily: CARD_FONT.hand, fontSize: handSize(record.title, Math.min(62, height * 0.64), room), lineHeight: 1.15, color: C.labelInk }}>
          {record.title}
        </div>
        {record.artist ? (
          <div style={{ ...oneLine, flexShrink: 0, maxWidth: ARTIST_W, marginLeft: 22, fontFamily: CARD_FONT.sans, fontSize: 23, color: C.labelInkSoft }}>
            {record.artist}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CrateCard({ name, records, total, sky }: { name: string; records: SpineRecord[]; total: number; sky: string }) {
  const height = spineHeight(records.length);
  const more = total - records.length;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: CRATE_CARD_SIZE.width,
        height: CRATE_CARD_SIZE.height,
        boxSizing: "border-box",
        padding: `64px ${PAD_X}px 0`,
        backgroundColor: C.deck900,
        backgroundImage: `url(${sky})`,
        backgroundSize: "100% 100%",
        fontFamily: CARD_FONT.sans,
        color: C.ink,
      }}
    >
      <div style={{ display: "flex", fontFamily: CARD_FONT.wide, fontSize: 38, letterSpacing: "-0.03em" }}>Pulsar</div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: records.length > 0 ? 306 : 700, width: "100%" }}>
        <div
          style={{
            display: "block",
            maxWidth: "100%",
            fontFamily: CARD_FONT.wide,
            fontSize: nameSize(name),
            lineHeight: 1.02,
            letterSpacing: "-0.045em",
            textAlign: "center",
            lineClamp: name.length > 46 ? 3 : 2,
            wordBreak: "break-word",
          }}
        >
          {name}
        </div>
        <div style={{ display: "flex", marginTop: 20, fontSize: 30, color: "rgba(246, 241, 255, 0.86)" }}>
          {recordCount(total)}
        </div>
      </div>

      {records.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", height: STACK_MAX_H, justifyContent: "center" }}>
          {records.map((r, i) => (
            <Spine key={i} record={r} index={i} height={height} />
          ))}
        </div>
      ) : null}
      {records.length > 0 && more > 0 ? (
        // On the record's own label, above the hole, and lying as flat as it does.
        <div style={{ position: "absolute", left: 0, top: 1166, display: "flex", justifyContent: "center", width: CRATE_CARD_SIZE.width, fontFamily: CARD_FONT.hand, fontSize: 56, lineHeight: 1, color: C.labelInk, transform: "scaleY(0.62)" }}>
          {`and ${more} more`}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Bound everything before it reaches the layout: the route has validated the
 * request, but the build script and tests call this directly, and a card has
 * to come out right for whatever a crate in localStorage holds.
 */
export function normalizeCrate(input: CrateCardInput) {
  const records = input.records.slice(0, CARD_LIMITS.records).map((r) => ({
    title: clip(r.title, CARD_LIMITS.title) || "Untitled",
    artist: clip(r.artist, CARD_LIMITS.artist),
  }));
  const total = Math.max(records.length, Math.floor(Number(input.total) || 0), input.records.length);
  return { name: clip(input.name, CARD_LIMITS.name) || "Crate", records, total };
}

export async function renderCrateCard(input: CrateCardInput): Promise<string> {
  const card = normalizeCrate(input);
  const sky = await cardSky("crate");
  return renderSvg(
    (fix: Fix) => (
      <CrateCard
        name={fix(card.name)}
        records={card.records.map((r) => ({
          title: fix(r.title),
          artist: fix(r.artist),
          // Seeded by the artist as written, not as drawn: fix() can turn
          // 米津玄師 into "—", and every such artist would share one stripe
          // instead of the colour the tape has in the crate.
          accent: cardAccent(r.artist),
        }))}
        total={card.total}
        sky={sky}
      />
    ),
    CRATE_CARD_SIZE,
  );
}
