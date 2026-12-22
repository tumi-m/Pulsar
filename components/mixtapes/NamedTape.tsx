import "./named-tape.css";

/**
 * Where the writing goes on each blank tape: a unit along the label's line, a
 * unit down it, and where it starts, in the picture's pixels. Printed by
 * `scripts/motion/render-tapes.mjs blank`, which takes the pictures.
 */
const LINE = [
  [47.125, 0.953, 3.162, 51.27, 222.924, 165.895],
  [49.297, -9.251, 4.339, 47.65, 214.425, 198.457],
  [49.926, -5.476, 0.429, 46.387, 218.972, 187.604],
  [48.313, -2.947, 5.912, 51.107, 213.995, 178.777],
] as const;
/** The line's length, in those units. */
const ROOM = 7.2;

/** The same name always gets the same tape. */
export const tapeFor = (name: string) => [...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 7) % LINE.length;

/** A cassette with a name on it, written by hand. For tapes that aren't Pulsar's own, which are photographed with theirs. */
export function NamedTape({ name, className = "" }: { name: string; className?: string }) {
  const n = tapeFor(name);
  const said = name.length > 34 ? `${name.slice(0, 33).trim()}…` : name;
  // A letter of this hand is two fifths as wide as it is tall.
  const size = Math.min(1.12, ROOM / (Math.max(1, said.length) * 0.4));
  return (
    <span className={`named-tape ${className}`} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size and format */}
      <img src={`/tapes/blank-${n}.avif`} alt="" width={760} height={540} draggable={false} />
      <svg viewBox="0 0 760 540">
        <g transform={`matrix(${LINE[n].join(" ")})`}>
          {/* A font this small is refused by some browsers, so it is drawn big and scaled. */}
          <text fontSize={size * 100} transform="scale(.01) rotate(-1)" y={-3}>
            {said}
          </text>
        </g>
      </svg>
    </span>
  );
}
