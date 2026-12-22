import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MixtapePage } from "@/components/mixtapes/MixtapePage";
import { MIXTAPES, mixtape } from "@/lib/mixtapes";
import { social } from "@/lib/social";

type Params = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => MIXTAPES.map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const tape = mixtape((await params).slug);
  if (!tape) return {};
  const title = `${tape.title}, a Pulsar mixtape`;
  const description = `${tape.line} With ${tape.songs.slice(0, 4).map((s) => s.artist).join(", ")} and ${tape.songs.length - 4} more.`;
  return { title, description, openGraph: { title, description, type: "music.playlist", url: `/mixtapes/${tape.slug}`, images: [social(tape.slug, `A cassette with ${tape.title} written on it`)] } };
}

export default async function Page({ params }: Params) {
  const { slug } = await params;
  const index = MIXTAPES.findIndex((t) => t.slug === slug);
  if (index < 0) notFound();
  const { slug: to, title } = MIXTAPES[(index + 1) % MIXTAPES.length];
  return <MixtapePage key={slug} tape={MIXTAPES[index]} index={index} next={{ slug: to, title }} />;
}
