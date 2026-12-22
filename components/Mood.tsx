import type { QuizOption } from "@/lib/taste";
import "./quiz.css";

/**
 * One of the survey's pictures (scripts/motion/render-moods.mjs), breathing very
 * slowly. The storm flashes and the television rolls; everything else only drifts.
 */
export function Mood({ kind, sizes, eager = false }: { kind: QuizOption["visual"]; sizes: string; eager?: boolean }) {
  return (
    <span className="mood" data-kind={kind}>
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size and format */}
      <img
        src={`/moods/${kind}-s.webp`}
        srcSet={`/moods/${kind}-s.webp 420w, /moods/${kind}.webp 1200w`}
        sizes={sizes}
        alt=""
        width={1200}
        height={1200}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
      />
    </span>
  );
}
