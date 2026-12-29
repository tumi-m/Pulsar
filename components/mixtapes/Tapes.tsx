import Link from "next/link";
import { MIXTAPES, tapeImage, type Mixtape } from "@/lib/mixtapes";
import "./mixtapes.css";

/** One tape: its photograph, its name and who it's for. */
export function Tape({ tape, eager = false }: { tape: Mixtape; eager?: boolean }) {
  return (
    <Link href={`/mixtapes/${tape.slug}`} prefetch={false} className="tape">
      {/* A plain picture: it is already the right size and a few kilobytes. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={tapeImage(tape.slug)} alt="" width={760} height={540} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} className="tape-photo" />
      <span className="tape-name mt-1">{tape.title}</span>
      <span className="tape-line">{tape.line}</span>
    </Link>
  );
}

/** The home page's row of them. */
export function TapeShelf() {
  return (
    <section aria-labelledby="mixtapes" className="mx-auto max-w-[1720px] pb-10 pt-8 md:pb-14 md:pt-12">
      <div className="flex items-baseline justify-between gap-4 px-4 md:px-7">
        <h2 id="mixtapes" className="font-wide text-[25px] font-light tracking-[-0.03em]">
          Mixtapes
        </h2>
        <Link href="/mixtapes" className="reach panel-link text-[14px]">
          All twelve
        </Link>
      </div>
      <div className="tape-shelf mt-1">
        {MIXTAPES.map((t) => (
          <Tape key={t.slug} tape={t} />
        ))}
      </div>
    </section>
  );
}
