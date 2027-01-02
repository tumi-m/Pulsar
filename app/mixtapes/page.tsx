import type { Metadata } from "next";
import { Tape } from "@/components/mixtapes/Tapes";
import { MIXTAPES } from "@/lib/mixtapes";
import { SOCIAL } from "@/lib/social";

export const metadata: Metadata = {
  title: "Mixtapes on Pulsar",
  description: "Twelve tapes, twelve songs each, in an order somebody thought about. Play them, keep them, or send them to your streaming service.",
  openGraph: { title: "Mixtapes on Pulsar", description: "Twelve tapes, twelve songs each, in an order somebody thought about.", type: "website", images: [SOCIAL] },
};

export default function MixtapesPage() {
  return (
    <div className="page-foot min-h-screen pb-[calc(var(--page-foot)_+_72px)]">
      <header className="hero hero-page !pb-6 text-center">
        <div className="hero-dusk" aria-hidden />
        <h1 className="hero-title">Mixtapes</h1>
        <p className="mx-auto mt-4 max-w-[44ch] text-[17px] leading-relaxed text-cream/90 [text-wrap:balance] md:text-[20px]">
          Twelve songs each, two sides, in an order somebody thought about.
        </p>
      </header>
      <div className="mx-auto grid max-w-[1320px] grid-cols-2 gap-x-5 gap-y-9 px-4 md:grid-cols-3 md:gap-x-10 md:gap-y-14 md:px-9 lg:grid-cols-4">
        {MIXTAPES.map((t, i) => (
          <Tape key={t.slug} tape={t} eager={i < 6} />
        ))}
      </div>
    </div>
  );
}
